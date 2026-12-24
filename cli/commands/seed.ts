import { existsSync, readFileSync } from "node:fs";
import { encodeFunctionData, keccak256, maxUint64, parseAbi, parseEther, zeroAddress, type Address } from "viem";
import { low, toEvent } from "../core/events.js";
import { readTape } from "../core/tape.js";
import { compare, type Planted } from "../core/seed.js";
import { WILDCARD, CHAIN } from "../lib/chains.js";
import { deployments, saveDeployment } from "../lib/deployments.js";
import { UsageError } from "../lib/env.js";
import { writeJson } from "../lib/files.js";
import { LABELS_FILE, readLabels, type Labels } from "../lib/labels.js";
import * as live from "../lib/live.js";
import { errorMessage, log } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { scan } from "./scan.js";
import { initWallets } from "./wallets.js";

/**
 * Two kinds of demo treasury on chain 97, with exposures planted on purpose (P3-C1 to C4):
 *   SHOWCASE     stays exposed, so that anyone can scan it. Nothing here ever revokes on it.
 *   RECORDING_n  for the live revoke in the video. Each run of `seed recording` makes a new one.
 * Every step is saved, so a run that stops halfway continues where it stopped.
 */
export const SEED_FILE = "data/seed.json";
const USDC = CHAIN.cUSDCMock as Address;
/** After 31 March 2027, so that judges see the planted access as active. */
const END_OF_2027 = Date.UTC(2027, 11, 31, 23, 59, 59) / 1_000;
const NO_EXPIRY = 2 ** 48 - 1;
const M = 1_000_000n;

const PEOPLE = {
  SEED_OPERATOR: "Old payout bot",
  SEED_LIMITED: "Payout bot with a limit",
  SEED_BOOKKEEPER: "Bookkeeper",
  SEED_ADVISER: "Former adviser",
  SEED_FORMER: "Former accountant, access ended",
  SEED_SUPPORT: "Support desk of the demoEUR token",
  SEED_OBSERVER: "Former observer",
  SEED_AUDITOR: "Last year's auditor",
  SEED_COLLEAGUE: "The auditor's colleague",
  SEED_SUPPLIER: "Supplier",
} as const;
const CONTRACTS = { DemoToken: "demoEUR token", DemoLimitToken: "demoGBP token, with operator limits", DemoPayouts: "Payout app", DemoAirdropToken: "Airdrop token" } as const;
type Contract = keyof typeof CONTRACTS;

export interface SeededPayment {
  token: string;
  handle: Hex;
  amount: string;
  tx: Hex;
  block: number;
}
export interface Treasury {
  address: Address;
  complete: boolean;
  steps: Record<string, any>;
  planted: Planted[];
  /** payments in cUSDCMock that nobody has decrypted: the SDK keeps values it has seen (P3-C3) */
  notDecrypted: SeededPayment[];
  /** set once the treasury was used for something else: what was planted is checked at this block */
  changedAfter?: { block: number; why: string };
  /** kept for one use: no command sends from it */
  reserved?: string;
}
export type SeedFile = Record<string, Treasury>;
/** The block of its last step. */
export const madeAt = (t: Treasury): number => Math.max(0, ...Object.values(t.steps).map((s) => Number(s?.block ?? 0)));
/**
 * Up to which block the plan must hold. Null: always, because SHOWCASE and reserved treasuries stay as they are. Every other
 * one is there to be changed: whoever ends a permission on it, as the README shows, must not get a failing test.
 */
export const plantedUntil = (name: string, t: Treasury): number | null => t.changedAfter?.block ?? (name === "SHOWCASE" || t.reserved ? null : madeAt(t));
export const readSeed = (): SeedFile => (existsSync(SEED_FILE) ? (JSON.parse(readFileSync(SEED_FILE, "utf8")) as SeedFile) : {});

const ABI = parseAbi([
  "function setOperator(address operator, uint48 until)",
  "function setObserver(address account, address observer)",
  "function observer(address account) view returns (address)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function mint(address to, uint64 amount)",
  "function addReader(address reader)",
  "function pay(address token, address to, bytes32 amount, bytes proof)",
  "function payAndGetAirdrop(address token, address to, bytes32 amount, bytes proof)",
]);
const LIMIT_ABI = parseAbi(["function setOperator(address operator, uint48 until, bytes32 limit, bytes proof)"]);
const ERC20 = parseAbi(["function mint(address to, uint256 amount)", "function approve(address spender, uint256 amount) returns (bool)", "function wrap(address to, uint256 amount) returns (bytes32)"]);

/** A node that is a moment behind can refuse a call that is fine. Only a call that was never sent is tried again. */
async function steady<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const m = errorMessage(e);
      if (i >= 4 || !/execution reverted|nonce too low|replacement transaction/i.test(m) || /^transaction reverted/.test(m)) throw e;
      await live.sleep(2_000);
    }
  }
}
const call = async (from: string, to: Address, functionName: string, args: readonly unknown[], abi: unknown = ABI) => {
  const r = await steady(() => live.send(from, to, encodeFunctionData({ abi, functionName, args } as never)));
  return { tx: r.transactionHash, block: Number(r.blockNumber) };
};
const acl = async (from: string, calls: Parameters<typeof live.aclCalls>[1]) => {
  const r = await steady(() => live.aclCalls(from, calls));
  return { tx: r.transactionHash, block: Number(r.blockNumber) };
};

/** Our demo contracts, deployed once and shared by all seeded treasuries. */
async function contracts(): Promise<Record<Contract, Address>> {
  const out = {} as Record<Contract, Address>;
  for (const name of Object.keys(CONTRACTS) as Contract[]) {
    const known = deployments()[name];
    if (known && keccak256((await live.pub().getCode({ address: known.address })) ?? "0x") === known.codeHash) out[name] = known.address;
    else {
      const d = await live.deploy("TREASURY", name);
      saveDeployment(name, d);
      out[name] = d.address;
      if (name === "DemoToken") await call("TREASURY", d.address, "addReader", [live.addressOf("SEED_SUPPORT")]);
    }
  }
  return out;
}

export function addLabels(more: Labels): void {
  const all = { ...readLabels(), ...more };
  writeJson(LABELS_FILE, Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1))));
}
const seeded = (address: string, name: string): Labels => ({ [low(address)]: { name, note: "seeded demo" } });

/** Make SHOWCASE, or a new RECORDING treasury. */
export async function seed(kind: string): Promise<{ name: string; treasury: Treasury }> {
  if (kind !== "showcase" && kind !== "recording") throw new UsageError("seed what? showcase or recording");
  const file = readSeed();
  let name = "SHOWCASE";
  if (kind === "recording") {
    const n = Object.keys(file).filter((k) => k.startsWith("RECORDING_")).length;
    name = n && !file[`RECORDING_${n}`]!.complete ? `RECORDING_${n}` : `RECORDING_${n + 1}`;
  }
  const done = file[name];
  if (done?.complete) return { name, treasury: done };
  initWallets(".env", [name, ...Object.keys(PEOPLE)]);
  const T = live.addressOf(name);
  const at = live.addressOf;
  const t: Treasury = (file[name] ??= { address: T, complete: false, steps: {}, planted: [], notDecrypted: [] });
  if (t.address !== T) throw new UsageError(`${name} in ${SEED_FILE} belongs to another key than the one in .env`);
  const save = () => writeJson(SEED_FILE, { ...readSeed(), [name]: t });
  const once = async <R>(step: string, f: () => Promise<R>): Promise<R> => {
    if (!(step in t.steps)) {
      const r = await f();
      t.steps[step] = JSON.parse(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
      save();
      log("seed.step", { treasury: name, step });
    }
    return t.steps[step] as R;
  };
  // Everybody shares our demo contracts. A reader that was planted when they were deployed is the first maker's wallet.
  const [old, planted] = [deployments().DemoToken?.address, Object.values(file).flatMap((x) => x.planted).find((p) => p.what === "token-level reader")?.account];
  const c = await contracts();
  const reader = (old === c.DemoToken && planted) || at("SEED_SUPPORT");
  addLabels({
    ...seeded(T, kind === "showcase" ? "Showcase treasury" : `Recording treasury ${name.split("_")[1]}`),
    ...Object.assign({}, ...Object.entries(PEOPLE).map(([k, v]) => seeded(at(k), v)), ...(Object.entries(CONTRACTS) as [Contract, string][]).map(([k, v]) => seeded(c[k], v))),
  });

  const payments = kind === "showcase" ? [48_200n, 12_750n, 9_990n, 31_400n, 27_315n] : [52_000n, 18_400n, 7_250n, 64_900n, 23_100n, 41_780n, 15_600n, 36_250n];
  const pay = (step: string, token: Address, amounts: bigint[]) =>
    once(step, async () => {
      const paid: live.Payment[] = [];
      await steady(() => live.pay("PAYER", token, T, amounts, paid));
      return paid.map((p) => ({ handle: p.handle, amount: String(p.amount), tx: p.tx, block: p.block }));
    });
  /** Pay the supplier through an app that is an operator for three minutes only. */
  const through = (step: string, app: Address, functionName: string, amount: bigint) =>
    once(step, async () => {
      const e = await live.encrypt(name, USDC, [amount], app);
      const { timestamp } = await live.pub().getBlock();
      await call(name, USDC, "setOperator", [app, Number(timestamp) + 180]);
      await live.settled(() => live.pub().readContract({ address: USDC, abi: ABI, functionName: "isOperator", args: [T, app] }), true);
      return call(name, app, functionName, [USDC, at("SEED_SUPPLIER"), e.handles[0], e.proof]);
    });
  const observer = (who: Address) => live.settled(async () => low(await live.pub().readContract({ address: c.DemoToken, abi: ABI, functionName: "observer", args: [T] })) === low(who), true);

  // Gas, and enough cUSDCMock for the payer.
  const total = payments.reduce((a, b) => a + b, 0n) * M;
  await Promise.all([
    once("gas", async () => {
      await live.send("TREASURY", T, "0x", parseEther("0.004"));
      if ((await live.pub().getBalance({ address: at("SEED_AUDITOR") })) < parseEther("0.0005")) await live.send("TREASURY", at("SEED_AUDITOR"), "0x", parseEther("0.001"));
      return true;
    }),
    once("payer", async () => {
      // In a fresh clone only TREASURY has test BNB, and nobody has demo tokens (P7-F).
      if ((await live.pub().getBalance({ address: at("PAYER") })) < parseEther("0.002")) await live.send("TREASURY", at("PAYER"), "0x", parseEther("0.004"));
      await live.settled(async () => (await live.pub().getBalance({ address: at("PAYER") })) > 0n, true);
      for (const token of [c.DemoToken, c.DemoLimitToken]) await call("PAYER", token, "mint", [at("PAYER"), 10_000n * M]);
      await call("PAYER", CHAIN.USDCMock as Address, "mint", [at("PAYER"), total], ERC20);
      await call("PAYER", CHAIN.USDCMock as Address, "approve", [USDC, total], ERC20);
      return call("PAYER", USDC, "wrap", [at("PAYER"), total], ERC20);
    }),
  ]);
  await live.settled(async () => (await live.pub().getBalance({ address: T })) > 0n, true);

  // The payer and the treasury send at the same time: each has its own transaction numbers.
  const [main, own] = await Promise.all([
    pay("payments", USDC, payments.map((x) => x * M)),
    (async () => ({
      watch: await once("observer", () => call(name, c.DemoToken, "setObserver", [T, at("SEED_OBSERVER")])),
      operator: await once("operator", () => call(name, USDC, "setOperator", [at("SEED_OPERATOR"), NO_EXPIRY])),
      limited: await once("operator with a limit", async () => {
        const e = await live.encrypt(name, c.DemoLimitToken, [2_500n * M]);
        return call(name, c.DemoLimitToken, "setOperator", [at("SEED_LIMITED"), END_OF_2027, e.handles[0], e.proof], LIMIT_ABI);
      }),
      delegates: await once("delegates", () =>
        acl(name, [
          { functionName: "delegateForUserDecryption", args: [at("SEED_BOOKKEEPER"), USDC, BigInt(END_OF_2027)] },
          { functionName: "delegateForUserDecryption", args: [at("SEED_ADVISER"), WILDCARD, maxUint64] },
          { functionName: "delegateForUserDecryption", args: [at("SEED_FORMER"), USDC, BigInt(END_OF_2027)] },
        ]),
      ),
    }))(),
  ]);
  const [first, second] = main as [SeededPayment, SeededPayment];
  await observer(t.steps["observer removed"] ? zeroAddress : at("SEED_OBSERVER"));
  await live.settled(() => live.allowed(second.handle, T), true);
  const [, more] = await Promise.all([
    (async () => {
      await pay("demoEUR payments, observed", c.DemoToken, [3_300n * M, 1_150n * M]);
      await pay("demoGBP payment", c.DemoLimitToken, [6_400n * M]);
    })(),
    (async () => ({
      ended: await once("delegate ended", () => acl(name, [{ functionName: "revokeDelegationForUserDecryption", args: [at("SEED_FORMER"), USDC] }])),
      direct: await once("grant to the auditor", () => acl(name, [{ functionName: "allow", args: [first.handle, at("SEED_AUDITOR")] }])),
      open: await once("public amount", () => acl(name, [{ functionName: "allowForDecryption", args: [[second.handle]] }])),
      app: await through("paid through the app", c.DemoPayouts, "pay", 860n * M),
      attack: await through("paid through the airdrop contract", c.DemoAirdropToken, "payAndGetAirdrop", 1_240n * M),
    }))(),
  ]);
  const [reshare] = await Promise.all([
    once("re-share", async () => {
      await live.settled(() => live.allowed(first.handle, at("SEED_AUDITOR")), true);
      return acl("SEED_AUDITOR", [{ functionName: "allow", args: [first.handle, at("SEED_COLLEAGUE")] }]);
    }),
    once("observer removed", () => call(name, c.DemoToken, "setObserver", [T, zeroAddress])),
  ]);
  await observer(zeroAddress);
  await pay("demoEUR payment, not observed", c.DemoToken, [2_020n * M]);

  const plant = (what: string, who: string, finding: string, tx: Hex): Planted => ({ what, account: low(who), finding, tx });
  t.planted = [
    plant("operator without expiry", at("SEED_OPERATOR"), "operator on cUSDCMock, no expiry", own.operator.tx),
    plant("operator with a limit", at("SEED_LIMITED"), "operator on demoGBP, with a limit", own.limited.tx),
    plant("delegate for one contract", at("SEED_BOOKKEEPER"), "delegate for cUSDCMock", own.delegates.tx),
    plant("wildcard delegate", at("SEED_ADVISER"), "delegate for every contract", own.delegates.tx),
    plant("token-level reader", reader, "token-level reader on demoEUR", deployments().DemoToken!.tx),
    plant("ex-observer", at("SEED_OBSERVER"), "permanent access, past-observer", own.watch.tx),
    plant("direct grant to an auditor", at("SEED_AUDITOR"), "permanent access, you-allowed", more.direct.tx),
    plant("re-share by the auditor", at("SEED_COLLEAGUE"), "permanent access, re-share", reshare.tx),
    plant("app that gave itself access", c.DemoPayouts, "permanent access, self-grant", more.app.tx),
    plant("airdrop attack (A1)", c.DemoAirdropToken, "permanent access, self-grant", more.attack.tx),
    plant("public amount", T, "public, 1", more.open.tx),
  ];
  t.notDecrypted = (main as SeededPayment[]).slice(2).map((p) => ({ ...p, token: "cUSDCMock" }));
  t.complete = true;
  save();
  return { name, treasury: t };
}

/** Does `scan` find every planted exposure of this treasury, and nothing that nobody planted? No RPC. */
export function checkSeed(name: string, seed = readSeed(), tape = readTape()) {
  const t = seed[name.toUpperCase()];
  if (!t) throw new UsageError(`there is no seeded treasury called ${name}; known: ${Object.keys(seed).join(", ") || "none"}`);
  const { block } = tape.manifest.pinned;
  if (madeAt(t) > block) throw new UsageError(`${name.toUpperCase()} was made up to block ${madeAt(t)}, and the saved history ends at block ${block}. Bring it up to date first: npm run heimdall -- tape update`);
  const events = tape.logs.map(toEvent);
  const until = plantedUntil(name.toUpperCase(), t);
  const report = scan(t.address, tape, until ? events.filter((e) => e.block <= until) : events);
  const r = compare(t.planted, report);
  return { treasury: name.toUpperCase(), address: t.address, note: "seeded demo", planted: t.planted.length, ok: !r.missing.length && !r.unexplained.length && t.complete, ...r, notCounted: report.notCounted, conclusion: report.summary.conclusion, scanHash: report.hashes.report };
}
