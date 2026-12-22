/**
 * P3-B5 and B7, live on chain 97. Evidence goes to reports/p3-disclosure.json.
 *   npx tsx cli/spikes/disclosure-live.ts limits | setup | disclose | refuse | leftout
 */
import { existsSync, readFileSync } from "node:fs";
import { encodeFunctionData, parseAbi, parseEther, parseEventLogs, stringToHex, toFunctionSelector, type Address } from "viem";
import { check, contractInUse, create, disclose } from "../commands/disclosure.js";
import { initWallets } from "../commands/wallets.js";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { loadDotEnv, redact } from "../lib/env.js";
import { writeJson } from "../lib/files.js";
import * as live from "../lib/live.js";
import { errorMessage } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { sources } from "../lib/sources.js";

const OUT = "reports/p3-disclosure.json";
const TOKEN = CHAIN.cUSDCMock as Address;
const PAYMENTS = [1_250_000_000n, 980_000_000n, 2_475_500_000n, 310_250_000n, 1_600_000_000n]; // 6 decimals
loadDotEnv();
/** A holder and an auditor that no earlier test has touched. */
initWallets(".env", ["BOOKS", "REVIEWER", "REVIEWER2"]);
const at = live.addressOf;
const sd = () => contractInUse().address as Address;
const load = (): Record<string, any> => (existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: CHAIN.id });
const save = (step: string, v: unknown) => {
  writeJson(OUT, { ...load(), [step]: v });
  console.log(redact(JSON.stringify({ [step]: v }, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 1)).slice(0, 6_000));
};
const need = (step: string) => load()[step] ?? (() => { throw new Error(`run "${step}" first`); })();
const LIMITS = parseAbi(["error HCUTransactionLimitExceeded()", "error HCUTransactionDepthLimitExceeded()", "error HCUBlockLimitExceeded()"]);
const abi = [...DISCLOSURE_ABI, ...LIMITS];
const add = (id: bigint, amounts: Hex[]) => encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "add", args: [id, amounts] });
/** The name of the error a call would revert with, or "ACCEPTED". */
async function refusal(from: string, functionName: string, args: readonly unknown[]): Promise<string> {
  try {
    await live.pub().simulateContract({ address: sd(), abi, functionName, args, account: at(from) } as never);
    return "ACCEPTED";
  } catch (e) {
    const text = JSON.stringify(e, (_k, x) => (typeof x === "bigint" ? String(x) : x)) + String(e) + String((e as { cause?: unknown }).cause);
    const known = abi.filter((x) => x.type === "error").map((x) => [toFunctionSelector(`${x.name}(${x.inputs.map((i) => i.type).join()})`), x.name] as const);
    return known.find(([selector, name]) => text.includes(selector) || text.includes(`${name}(`))?.[1] ?? errorMessage(e).slice(0, 200);
  }
}

async function open(from: string, auditor: Address, label: string): Promise<bigint> {
  const now = await live.pub().getBlockNumber();
  const r = await live.send(from, sd(), encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "open", args: [auditor, TOKEN, 0, now - 1_000n, now - 1n, stringToHex(label, { size: 32 })] }));
  return parseEventLogs({ abi: DISCLOSURE_ABI, logs: r.logs, eventName: "Opened" })[0]!.args.id;
}

const steps: Record<string, () => Promise<void>> = {
  /** B5: gas of a batch of 100, the largest batch that works, and the first one that fails. */
  async limits() {
    const N = 126;
    const maker = JSON.parse(readFileSync("reports/p1-permissions.json", "utf8")).setup.maker.address as Address;
    const m = live.artifact("HandleMaker").abi;
    const amounts: Hex[] = [];
    for (let i = 0; i < N; i += 63) {
      const r = await live.send("TREASURY", maker, encodeFunctionData({ abi: m, functionName: "make", args: [Array.from({ length: 63 }, (_, k) => BigInt(1_000 + i + k)), at("TREASURY")] }));
      amounts.push(...(parseEventLogs({ abi: m, logs: r.logs, eventName: "Made" })[0] as unknown as { args: { amounts: Hex[] } }).args.amounts);
    }
    const allow = [];
    for (const part of [amounts.slice(0, 100), amounts.slice(100)]) {
      const r = await live.aclCalls("TREASURY", part.map((h) => ({ functionName: "allow" as const, args: [h, sd()] })));
      allow.push({ amounts: part.length, tx: r.transactionHash, gas: r.gasUsed });
    }
    // Every ID gets its own auditor, because an amount can be used once per auditor.
    const a = await open("TREASURY", at("REVIEWER"), "limits: 100");
    const b = await open("TREASURY", at("REVIEWER2"), "limits: most");
    await live.settled(async () => (await live.pub().readContract({ address: sd(), abi: DISCLOSURE_ABI, functionName: "count" })) >= b, true);
    let lo = 1;
    let hi = N + 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((await refusal("TREASURY", "add", [b, amounts.slice(0, mid)])) === "ACCEPTED") lo = mid;
      else hi = mid;
    }
    const why = hi <= N ? await refusal("TREASURY", "add", [b, amounts.slice(0, hi)]) : "none";
    const hundred = await live.send("TREASURY", sd(), add(a, amounts.slice(0, 100)));
    const tooMany = hi <= N ? await live.send("TREASURY", sd(), add(b, amounts.slice(0, hi)), 0n, 15_000_000n) : null;
    const most = await live.send("TREASURY", sd(), add(b, amounts.slice(0, lo)));
    save("limits", { allow, batchOf100: { tx: hundred.transactionHash, gas: hundred.gasUsed }, most: { amounts: lo, tx: most.transactionHash, gas: most.gasUsed }, firstFailure: tooMany && { amounts: hi, tx: tooMany.transactionHash, status: tooMany.status, reason: why } });
  },

  /** Gas, test tokens, and five confidential payments to a holder with no history. */
  async setup() {
    const erc20 = parseAbi(["function mint(address to, uint256 amount)", "function approve(address spender, uint256 amount) returns (bool)", "function wrap(address to, uint256 amount) returns (bytes32)"]);
    const total = 10_000_000_000n;
    const call = (to: Address, functionName: "mint" | "approve" | "wrap", args: readonly unknown[]) => live.send("PAYER", to, encodeFunctionData({ abi: erc20, functionName, args } as never));
    await live.send("OUTSIDER", at("BOOKS"), "0x", parseEther("0.003"));
    await call(CHAIN.USDCMock, "mint", [at("PAYER"), total]);
    await call(CHAIN.USDCMock, "approve", [TOKEN, total]);
    await call(TOKEN, "wrap", [at("PAYER"), total]);
    const payments = await live.pay("PAYER", TOKEN, at("BOOKS"), PAYMENTS);
    save("setup", { holder: at("BOOKS"), auditor: at("REVIEWER"), payer: at("PAYER"), payments });
  },

  /** B7: one disclosure in 2 batches. Who can read what, asked through the SDK and from the relayer directly. */
  async disclose() {
    const { payments } = need("setup") as { payments: { handle: Hex; block: number; amount: string }[] };
    const from = payments[0]!.block;
    const to = payments.at(-1)!.block;
    while ((await live.pub().getBlock({ blockTag: "finalized" })).number < BigInt(to)) await live.sleep(1_000);
    const made = await create({ as: "BOOKS", auditor: at("REVIEWER"), token: TOKEN, direction: "in", from, to, label: "Q4 2026 incoming", batch: 3 }, sources());
    const expected = PAYMENTS.reduce((x, y) => x + y, 0n);
    await live.settled(() => live.allowed(made.total, at("REVIEWER")), true);
    const auditor = await live.captured("REVIEWER", made.total, sd(), { contracts: [sd(), TOKEN] });
    const control = await auditor.swap(made.total, sd()); // the same request shape works for the total
    const [holder, outsider] = await Promise.all([live.decrypt("BOOKS", made.total, sd()), live.decrypt("OUTSIDER", made.total, sd())]);
    // The disclosure contract is allowed on the payments too, so each one is tried in both contexts.
    const targets = [
      ...payments.flatMap((p, i) => [{ what: `payment ${i + 1}, through the token`, handle: p.handle, contract: TOKEN }, { what: `payment ${i + 1}, through the disclosure`, handle: p.handle, contract: sd() }]),
      ...made.running.slice(0, -1).map((h, i) => ({ what: `running total ${i + 1}`, handle: h, contract: sd() })),
    ];
    const refusals = [];
    for (const t of targets) {
      const [sdk, relayer, onChain] = [await live.decrypt("REVIEWER", t.handle, t.contract), await auditor.swap(t.handle, t.contract), await live.allowed(t.handle, at("REVIEWER"))];
      refusals.push({ ...t, sdk: sdk.ok ? "DECRYPTED" : sdk.error, relayer, allowedOnChain: onChain });
    }
    const pass = auditor.result.ok && String(auditor.result.value) === String(expected) && control.outcome === "decrypted" && holder.ok && !outsider.ok && made.addTxs.length === 2 && refusals.every((r) => r.sdk !== "DECRYPTED" && r.relayer.outcome === "refused" && !r.allowedOnChain);
    save("disclose", { ...made, expected, auditorReads: auditor.result, relayerControl: control, holderReads: holder, outsider, refusals, pass });
  },

  /** An old total plus one new payment, for the same auditor and for another one: both revert on chain. */
  async refuse() {
    const d = need("disclose") as { total: Hex; id: string };
    const { payments } = need("setup") as { payments: { handle: Hex }[] };
    const [fresh] = await live.pay("PAYER", TOKEN, at("BOOKS"), [77_000_000n]);
    await live.settled(() => live.allowed(fresh!.handle, at("BOOKS")), true);
    const allow = await live.aclCalls("BOOKS", [d.total, fresh!.handle].map((h) => ({ functionName: "allow" as const, args: [h, sd()] })));
    await live.settled(() => live.allowed(fresh!.handle, sd()), true);
    const out = [];
    for (const [who, auditor] of [["the same auditor", at("REVIEWER")], ["another auditor", at("REVIEWER2")]] as const) {
      const id = await open("BOOKS", auditor, "must be refused");
      await live.settled(async () => (await live.pub().readContract({ address: sd(), abi: DISCLOSURE_ABI, functionName: "disclosures", args: [id] }))[0] === at("BOOKS"), true);
      const reason = await refusal("BOOKS", "add", [id, [d.total, fresh!.handle]]);
      const r = await live.send("BOOKS", sd(), add(id, [d.total, fresh!.handle]), 0n, 2_000_000n);
      out.push({ attack: `old total plus one payment, for ${who}`, id: String(id), tx: r.transactionHash, status: r.status, reason });
      if (auditor === at("REVIEWER")) {
        const again = await refusal("BOOKS", "add", [id, [payments[0]!.handle, fresh!.handle]]);
        const r2 = await live.send("BOOKS", sd(), add(id, [payments[0]!.handle, fresh!.handle]), 0n, 2_000_000n);
        out.push({ attack: "a payment that is already in a total for this auditor", id: String(id), tx: r2.transactionHash, status: r2.status, reason: again });
      }
    }
    save("refuse", { allowTx: allow.transactionHash, freshPayment: fresh, attempts: out, pass: out.every((x) => x.status === "reverted") });
  },

  /** A disclosure for another auditor with one payment left out, and what `check` says about both. */
  async leftout() {
    const { payments } = need("setup") as { payments: { handle: Hex; block: number }[] };
    const d = need("disclose") as { id: string };
    const from = payments[0]!.block;
    const to = payments.at(-1)!.block;
    const bad = await disclose({ as: "BOOKS", auditor: at("REVIEWER2"), token: TOKEN, direction: "in", from, to, label: "one payment left out" }, payments.filter((_, i) => i !== 2).map((p) => p.handle));
    while ((await live.pub().getBlock({ blockTag: "finalized" })).number < BigInt(bad.closedInBlock)) await live.sleep(1_000);
    const [good, wrong] = [await check(d.id, sources()), await check(bad.id, sources())];
    writeJson("reports/disclosure-complete.json", good);
    writeJson("reports/disclosure-left-out.json", wrong);
    save("leftout", { id: bad.id, closeTx: bad.closeTx.tx, leftOut: payments[2]!.handle, complete: { id: d.id, result: good.result, conclusion: good.conclusion }, incomplete: { id: bad.id, result: wrong.result, conclusion: wrong.conclusion, missing: wrong.missing }, pass: good.result === "COMPLETE" && wrong.result === "NOT COMPLETE" && wrong.missing.length === 1 && wrong.missing[0]!.amount === payments[2]!.handle.toLowerCase() });
  },
};

const step = process.argv[2] ?? "";
if (!steps[step]) throw new Error(`usage: disclosure-live.ts ${Object.keys(steps).join(" | ")}`);
try {
  await steps[step]!();
} catch (e) {
  console.error(redact(`${step} failed: ${errorMessage(e)}`));
  process.exitCode = 2;
}
process.exit();
