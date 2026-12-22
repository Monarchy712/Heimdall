/**
 * P1 permission spike, live on chain 97. Each step saves its evidence to reports/p1-permissions.json, so a failed run
 * continues where it stopped.
 *   npx tsx cli/spikes/permissions.ts preflight | setup | a | b | c | d | e | inflight | etoken | f1 | f2
 */
import { existsSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, formatEther, http, parseAbi, parseEther, parseEventLogs, type Abi, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheChain } from "@zama-fhe/sdk/chains";
import { node } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import { ACL_ABI, decodeTokenLog, TOKEN_ABI } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import { loadDotEnv, redact, registerSecret, rpcUrlFromEnv } from "../lib/env.js";
import { writeJson } from "../lib/files.js";
import { errorMessage } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import type { Role } from "../commands/wallets.js";

const OUT = "reports/p1-permissions.json";
const TOKEN = CHAIN.cUSDCMock as Address;
const ACL = { address: CHAIN.acl as Address, abi: ACL_ABI } as const;
const ERC20 = parseAbi(["function mint(address to, uint256 amount)", "function approve(address spender, uint256 amount) returns (bool)"]);
const WRAPPER = parseAbi([
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)",
]);

// forge/interfaces/ICleartextHCULimit.sol:21-22 and IFHEVMExecutor.sol, so that a refusal has a name
const LIMIT_ERRORS = parseAbi(["error HCUTransactionLimitExceeded()", "error HCUTransactionDepthLimitExceeded()", "error HCUBlockLimitExceeded()", "error FHECollectionSizeInvalid(uint256 size, uint256 limit)"]);

loadDotEnv();
rpcUrlFromEnv(); // registers the first URL as a secret too
const url = rpcUrlFromEnv(process.env.RPC_BSC_TESTNET_2 ? "RPC_BSC_TESTNET_2" : "RPC_BSC_TESTNET");
const transport = http(url, { retryCount: 5, retryDelay: 500, timeout: 30_000 });
const pub = createPublicClient({ chain: CHAIN.viem, transport });
const account = (r: Role) => {
  const key = process.env[`HEIMDALL_TEST_KEY_${r}`] as Hex | undefined;
  if (!key) throw new Error(`no ${r} wallet; run: npm run heimdall -- wallets init`);
  registerSecret(key);
  return privateKeyToAccount(key);
};
const addr = (r: Role) => account(r).address;
const wallet = (r: Role) => createWalletClient({ account: account(r), chain: CHAIN.viem, transport });

/** A new SDK instance with empty storage, so no cached value or permit can make a decrypt look successful. */
function sdkFor(r: Role): ZamaSDK {
  const chain = { ...fheChain, network: url };
  return new ZamaSDK(createConfig({ chains: [chain], publicClient: pub as never, walletClient: wallet(r) as never, relayers: { [chain.id]: node() } as never, storage: new MemoryStorage(), telemetry: "off" }));
}

const evidence: Record<string, any> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: CHAIN.id };
const save = (step: string, v: unknown) => {
  // Re-read first: two steps may run at the same time.
  if (existsSync(OUT)) Object.assign(evidence, JSON.parse(readFileSync(OUT, "utf8")));
  evidence[step] = v;
  writeJson(OUT, evidence);
  console.log(redact(JSON.stringify({ [step]: v }, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2)));
};

/** The only way this file sends a transaction. Refuses any chain but 97. */
async function send(r: Role, to: Address | null, data: Hex, value = 0n, gas?: bigint) {
  const id = await pub.getChainId();
  if (id !== CHAIN.id) throw new Error(`refusing to send: chain ${id} is not ${CHAIN.id}`);
  const hash = await wallet(r).sendTransaction({ to, data, value, ...(gas ? { gas } : {}) } as never);
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== "success" && !gas) throw new Error(`transaction reverted: ${hash}`);
  return receipt;
}
const artifact = (name: string) => JSON.parse(readFileSync(`out/${name}.sol/${name}.json`, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
async function deploy(name: string) {
  const r = await send("TREASURY", null, artifact(name).bytecode.object);
  if (!r.contractAddress) throw new Error(`${name} was not deployed`);
  return { address: r.contractAddress, tx: r.transactionHash, gas: r.gasUsed };
}
const timed = async <T>(f: () => Promise<T>) => {
  const t = Date.now();
  try {
    return { ok: true as const, value: await f(), ms: Date.now() - t };
  } catch (e) {
    const x = e as Error & { code?: string };
    return { ok: false as const, error: `${x.name}: ${errorMessage(e).slice(0, 220)}`, ms: Date.now() - t };
  }
};
const decrypt = (r: Role, handle: Hex, contract: Address) => timed(async () => (await sdkFor(r).decryption.decryptValues([{ encryptedValue: handle, contractAddress: contract }]))[handle]);
const decryptAs = (r: Role, delegator: Address, handle: Hex, contract: Address) =>
  timed(async () => (await sdkFor(r).decryption.delegatedDecryptValues([{ encryptedValue: handle, contractAddress: contract }], delegator))[handle]);
/**
 * Decrypt through the SDK while recording the signed relayer request, so it can be sent again with other amounts.
 * The signature covers contracts, key and time window, not the amounts. This bypasses the SDK's own checks, so a refusal
 * is the network's answer.
 */
async function captured(r: Role, handle: Hex, contract: Address, o: { contracts?: Address[]; delegator?: Address } = {}) {
  const sdk = sdkFor(r);
  const realFetch = globalThis.fetch;
  let req: { url: string; init: RequestInit } | undefined;
  globalThis.fetch = (async (u: any, init?: RequestInit) => {
    const link = String(u?.url ?? u);
    if (init?.method === "POST" && link.includes("user-decrypt")) req = { url: link, init: { ...init } };
    return realFetch(u, init);
  }) as typeof fetch;
  try {
    const result = await timed(async () => {
      if (o.contracts) await sdk.permits.grantPermit(o.contracts);
      const input = [{ encryptedValue: handle, contractAddress: contract }];
      return (o.delegator ? await sdk.decryption.delegatedDecryptValues(input, o.delegator) : await sdk.decryption.decryptValues(input))[handle];
    });
    const swap = (h: Hex, c: Address, polls?: number) => {
      if (!req) throw new Error("no relayer request was recorded");
      return relay(req, JSON.stringify({ ...JSON.parse(String(req.init.body)), handleContractPairs: [{ handle: h, contractAddress: c }] }), polls);
    };
    return { result, swap, endpoint: req ? new URL(req.url).pathname : null, fields: req ? Object.keys(JSON.parse(String(req.init.body))) : [] };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const allowed = (h: Hex, a: Address) => pub.readContract({ ...ACL, functionName: "persistAllowed", args: [h, a] });
/** RPC nodes can lag behind each other, so wait until a write shows in 6 reads in a row. Returns the wait in ms. */
async function settled(read: () => Promise<boolean>, want: boolean) {
  const t = Date.now();
  for (let same = 0; same < 6; ) {
    same = (await read()) === want ? same + 1 : 0;
    if (Date.now() - t > 60_000) throw new Error(`the RPC did not show the change (${want}) within 60 s`);
    if (same < 6) await sleep(150);
  }
  return Date.now() - t;
}
const need = (step: string) => {
  if (!evidence[step]) throw new Error(`run step "${step}" first`);
  return evidence[step];
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PAYMENTS = [1_250_000_000n, 980_000_000n, 2_475_500_000n, 310_250_000n, 1_600_000_000n]; // 6 decimals

const steps: Record<string, () => Promise<void>> = {
  /** No gas needed: checks the relayer, encryption, and what a transaction will cost. */
  async preflight() {
    const [gasPrice, balance, enc] = await Promise.all([
      pub.getGasPrice(),
      pub.getBalance({ address: addr("TREASURY") }),
      timed(async () => {
        const e = await sdkFor("PAYER").encrypt({ values: [{ value: 1n, type: "euint64" }], contractAddress: TOKEN, userAddress: addr("PAYER") });
        return { handles: e.encryptedValues.length, proofBytes: e.inputProof.length / 2 - 1 };
      }),
    ]);
    save("preflight", { gasPriceWei: gasPrice, treasuryBalance: formatEther(balance), encryption: enc });
  },

  /** Gas for the other wallets, test tokens, two contracts, and five confidential payments to the treasury. */
  async setup() {
    const total = 10_000_000_000n;
    const code = [artifact("SumSpike"), artifact("HandleMaker")];
    if (code.length !== 2) throw new Error("run forge build first");
    const gasPayer = await send("TREASURY", addr("PAYER"), "0x", parseEther("0.02"));
    const treasurySide = (async () => {
      const gasOutsider = await send("TREASURY", addr("OUTSIDER"), "0x", parseEther("0.005"));
      return { gasOutsider, sum: await deploy("SumSpike"), maker: await deploy("HandleMaker") };
    })();
    const payerSide = (async () => {
      const mint = await send("PAYER", CHAIN.USDCMock, encodeFunctionData({ abi: ERC20, functionName: "mint", args: [addr("PAYER"), total] }));
      const approve = await send("PAYER", CHAIN.USDCMock, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [TOKEN, total] }));
      const wrap = await send("PAYER", TOKEN, encodeFunctionData({ abi: WRAPPER, functionName: "wrap", args: [addr("PAYER"), total] }));
      // One proof can cover several values, and each transfer uses one of them.
      const e = await sdkFor("PAYER").encrypt({ values: PAYMENTS.map((value) => ({ value, type: "euint64" as const })), contractAddress: TOKEN, userAddress: addr("PAYER") });
      const payments = [];
      for (const [k, amount] of PAYMENTS.entries()) {
        const r = await send("PAYER", TOKEN, encodeFunctionData({ abi: WRAPPER, functionName: "confidentialTransfer", args: [addr("TREASURY"), e.encryptedValues[k] as Hex, e.inputProof] }));
        const t = r.logs.filter((l) => l.address.toLowerCase() === TOKEN.toLowerCase()).map((l) => decodeTokenLog(l as never)).find((x) => x?.kind === "transfer");
        if (t?.kind !== "transfer") throw new Error(`no transfer event in ${r.transactionHash}`);
        payments.push({ amount, handle: t.amount, tx: r.transactionHash, gas: r.gasUsed });
      }
      return { mint, approve, wrap, payments };
    })();
    const [t, p] = await Promise.all([treasurySide, payerSide]);
    save("setup", { gasTxs: [gasPayer.transactionHash, t.gasOutsider.transactionHash], mintTx: p.mint.transactionHash, approveTx: p.approve.transactionHash, wrapTx: p.wrap.transactionHash, sum: t.sum, maker: t.maker, payments: p.payments });
  },

  /** (a) The holder decrypts an amount it received; an unrelated wallet cannot. */
  async a() {
    const p = need("setup").payments[0];
    const [holder, outsider] = await Promise.all([decrypt("TREASURY", p.handle, TOKEN), decrypt("OUTSIDER", p.handle, TOKEN)]);
    save("a", { transferTx: p.tx, expected: p.amount, holder, outsider, pass: holder.ok && String(holder.value) === String(p.amount) && !outsider.ok });
  },

  /** (b) ACL.allow straight from a wallet, then the rest in one ACL.multicall. */
  async b() {
    const { payments, sum } = need("setup");
    const [first, ...rest] = payments.map((p: { handle: Hex }) => p.handle) as Hex[];
    const allow = (h: Hex) => encodeFunctionData({ abi: ACL_ABI, functionName: "allow", args: [h, sum.address] });
    const before = await allowed(first!, sum.address);
    const one = await send("TREASURY", CHAIN.acl, allow(first!));
    const many = await send("TREASURY", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "multicall", args: [rest.map(allow)] }));
    const after = await Promise.all([first!, ...rest].map((h) => allowed(h, sum.address)));
    save("b", { allowedBefore: before, directAllowTx: one.transactionHash, directAllowGas: one.gasUsed, multicallTx: many.transactionHash, multicallGas: many.gasUsed, allowedAfter: after, pass: !before && after.every(Boolean) });
  },

  /** (c) The contract sums the five payments; the auditor reads the total and none of the payments. */
  async c() {
    need("b");
    const { payments, sum } = need("setup");
    const { abi } = artifact("SumSpike");
    const r = await send("TREASURY", sum.address, encodeFunctionData({ abi, functionName: "sumFor", args: [payments.map((p: { handle: Hex }) => p.handle), addr("AUDITOR"), 1] }));
    const total = (parseEventLogs({ abi, logs: r.logs, eventName: "Total" })[0] as unknown as { args: { total: Hex } }).args.total;
    const expected = PAYMENTS.reduce((x, y) => x + y, 0n);
    const auditor = await captured("AUDITOR", total, sum.address, { contracts: [sum.address, TOKEN] });
    const auditorTotal = auditor.result;
    const relayer = [];
    for (const p of payments) relayer.push(await auditor.swap(p.handle, TOKEN));
    const relayerControl = await auditor.swap(total, sum.address); // the same request shape works for the total
    const [outsider, ...singles] = await Promise.all([
      decrypt("OUTSIDER", total, sum.address),
      ...payments.map((p: { handle: Hex }) => decrypt("AUDITOR", p.handle, TOKEN)),
    ]);
    const auditorAllowed = await Promise.all(payments.map((p: { handle: Hex }) => allowed(p.handle, addr("AUDITOR"))));
    // An outsider asks the contract to total the treasury's payments for the outsider's own eyes.
    const steal = encodeFunctionData({ abi, functionName: "sumFor", args: [payments.map((p: { handle: Hex }) => p.handle), addr("OUTSIDER"), 1] });
    const simulated = await timed(() => pub.simulateContract({ address: sum.address, abi, functionName: "sumFor", args: [payments.map((p: { handle: Hex }) => p.handle), addr("OUTSIDER"), 1], account: addr("OUTSIDER") }));
    const refused = await send("OUTSIDER", sum.address, steal, 0n, 1_000_000n);
    save("c", {
      sumTx: r.transactionHash, gas: r.gasUsed, total, expected, auditorTotal, auditorSingles: singles, auditorAllowedOnSingles: auditorAllowed,
      relayer: { endpoint: auditor.endpoint, fields: auditor.fields, totalAsControl: relayerControl, singles: relayer }, outsider,
      callerWithoutAccess: { tx: refused.transactionHash, status: refused.status, reason: simulated.ok ? "NOT REFUSED" : simulated.error },
      pass: relayerControl.outcome === "decrypted" && relayer.length === payments.length && relayer.every((x) => x.outcome === "refused") && auditorTotal.ok && String(auditorTotal.value) === String(expected) && singles.length === payments.length && singles.every((s) => !s.ok) && auditorAllowed.every((x) => !x) && !outsider!.ok && refused.status === "reverted" && !simulated.ok,
    });
  },

  /**
   * (d) Largest sum per transaction for each strategy. The search uses eth_call, then the largest size and the first
   * failing size are sent for real. PAYER sends, so this can run beside (c).
   */
  async d() {
    const { sum, maker } = need("setup");
    const N = 130;
    const SAFE = 100;
    const m = artifact("HandleMaker").abi;
    const handles: Hex[] = [];
    const makeTxs: Hex[] = [];
    for (let i = 0; i < N; i += 65) {
      const values = Array.from({ length: Math.min(65, N - i) }, (_, k) => BigInt(1_000 + i + k));
      const r = await send("PAYER", maker.address, encodeFunctionData({ abi: m, functionName: "make", args: [values, addr("PAYER")] }));
      handles.push(...(parseEventLogs({ abi: m, logs: r.logs, eventName: "Made" })[0] as unknown as { args: { amounts: Hex[] } }).args.amounts);
      makeTxs.push(r.transactionHash);
    }
    // The real flow: the owner allows every amount to the contract, 100 in one transaction and then the rest.
    const allowTxs = [];
    for (const part of [handles.slice(0, SAFE), handles.slice(SAFE)]) {
      const calls = part.map((h) => encodeFunctionData({ abi: ACL_ABI, functionName: "allow", args: [h, sum.address] }));
      const r = await send("PAYER", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "multicall", args: [calls] }));
      allowTxs.push({ amounts: part.length, tx: r.transactionHash, gas: r.gasUsed });
    }
    const abi = [...artifact("SumSpike").abi, ...LIMIT_ERRORS];
    const args = (n: number, s: number) => [handles.slice(0, n), addr("AUDITOR"), s] as const;
    const data = (n: number, s: number) => encodeFunctionData({ abi, functionName: "sumFor", args: args(n, s) });
    const sim = (n: number, s: number) => timed(() => pub.simulateContract({ address: sum.address, abi, functionName: "sumFor", args: args(n, s), account: addr("PAYER") }));
    const found = await Promise.all(
      ["sequential", "balanced tree", "native FHE.sum"].map(async (strategy, s) => {
        let lo = 1;
        let hi = N + 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if ((await sim(mid, s)).ok) lo = mid;
          else hi = mid;
        }
        const f = await sim(hi, s);
        return { strategy, s, largest: lo, firstFailure: hi, failure: f.ok ? "none" : f.error };
      }),
    );
    const results = [];
    for (const { s, ...f } of found) {
      const ok = await send("PAYER", sum.address, data(f.largest, s));
      const bad = f.firstFailure <= N ? await send("PAYER", sum.address, data(f.firstFailure, s), 0n, 15_000_000n) : null;
      results.push({ ...f, tx: ok.transactionHash, gas: ok.gasUsed, failTx: bad?.transactionHash, failStatus: bad?.status });
    }
    const safe = await send("PAYER", sum.address, data(SAFE, 1));
    save("d", { makeTxs, allowTxs, results, safeBatch: { size: SAFE, strategy: "balanced tree", tx: safe.transactionHash, gas: safe.gasUsed } });
  },

  /**
   * (e) Delegate, decrypt, revoke, and measure when access ends. PAYER delegates over the 130 amounts from (d), which
   * nobody has decrypted, so every probe asks for a new amount and no cache can answer it.
   */
  async e() {
    const { makeTxs } = need("d");
    const { sum } = need("setup");
    const m = artifact("HandleMaker").abi;
    const receipts = await Promise.all(makeTxs.map((hash: Hex) => pub.getTransactionReceipt({ hash })));
    const fresh = receipts.flatMap((r) => (parseEventLogs({ abi: m, logs: r.logs, eventName: "Made" })[0] as unknown as { args: { amounts: Hex[] } }).args.amounts);
    const value = (h: Hex) => 1_000 + fresh.indexOf(h);
    const used = new Set<Hex>(evidence.eUsed ?? []);
    const next = () => {
      const h = fresh.find((x) => !used.has(x));
      if (!h) throw new Error("no undecrypted amounts left; run d again");
      used.add(h);
      return h;
    };
    const runs = [];
    const dense = Array.from({ length: 16 }, (_, k) => k * 500); // twice a second for 8 s
    for (const [label, scope, tail] of [["one contract", sum.address, [12, 20, 30, 45]], ["one contract, repeated", sum.address, [12]], ["wildcard", WILDCARD, [12, 20]]] as [string, Address, number[]][]) {
      runs.push(await revokeRun(label, "PAYER", scope, sum.address, next, value, [...dense, ...tail.map((x) => x * 1000)]));
      save("eUsed", [...used]);
    }
    save("e", { documentedDelay: "about 10 blocks (a few seconds), SDK retry budget about 30 s: docs.zama.org/protocol/sdk/guides/delegated-decryption", runs, pass: runs.every((r) => r.pass) });
  },

  /** What happens to requests that are in flight when the revoke lands: follow each for up to 100 s. */
  async inflight() {
    const { sum } = need("setup");
    const { makeTxs } = need("d");
    const m = artifact("HandleMaker").abi;
    const receipts = await Promise.all(makeTxs.map((hash: Hex) => pub.getTransactionReceipt({ hash })));
    const all = receipts.flatMap((r) => (parseEventLogs({ abi: m, logs: r.logs, eventName: "Made" })[0] as unknown as { args: { amounts: Hex[] } }).args.amounts);
    const used = new Set<Hex>(evidence.eUsed ?? []);
    const next = () => {
      const h = all.find((x) => !used.has(x))!;
      used.add(h);
      return h;
    };
    const delegator = addr("PAYER");
    const delegate = addr("DELEGATE");
    const first = next();
    const view = () => pub.readContract({ ...ACL, functionName: "isHandleDelegatedForUserDecryption", args: [delegator, delegate, sum.address, first] });
    const g = await send("PAYER", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "delegateForUserDecryption", args: [delegate, sum.address, BigInt(Math.floor(Date.now() / 1000) + 86_400)] }));
    await settled(view, true);
    const c = await captured("DELEGATE", first, sum.address, { delegator });
    const offsets = [0, 1_000, 2_000, 3_000, 3_500, 4_000]; // the revoke is broadcast at 4 s
    const pending = offsets.map(async (wait) => {
      const handle = next();
      await sleep(wait);
      const sent = Date.now();
      const r = await c.swap(handle, sum.address, 100);
      return { sent, answeredAfterMs: Date.now() - sent, handle, ...r };
    });
    await sleep(4_000);
    const rv = await send("PAYER", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "revokeDelegationForUserDecryption", args: [delegate, sum.address] }));
    const raw = await Promise.all(pending);
    const block = await pub.getBlock({ blockNumber: rv.blockNumber });
    const minedMs = Number(block.timestamp) * 1000 + Number(BigInt(block.mixHash ?? "0x0") % 1000n);
    save("eUsed", [...used]);
    save("inflight", { delegateTx: g.transactionHash, revokeTx: rv.transactionHash, probes: raw.map(({ sent, ...r }) => ({ sentSecondsBeforeRevokeBlock: (minedMs - sent) / 1000, answeredSecondsAfterRevokeBlock: (sent + r.answeredAfterMs - minedMs) / 1000, ...r })) });
    const runs = evidence.e.runs.map((r: any) => ({ ...r, pass: judge(r) }));
    save("e", { ...evidence.e, runs, pass: runs.every((r: any) => r.pass) });
  },

  /** (e) again on the real token: a fresh payment is requested right after the revoke, another one later. */
  async etoken() {
    const { payments } = need("setup");
    const queue = [payments[0], payments[1], payments[2], payments[3]].map((p: { handle: Hex }) => p.handle);
    const value = (h: Hex) => Number(payments.find((p: { handle: Hex }) => p.handle === h).amount);
    const run = await revokeRun("cUSDCMock, one contract", "TREASURY", TOKEN, TOKEN, () => queue.shift()!, value, [3_000, 20_000]);
    save("etoken", run);
  },

  /** (f1) A direct allow() to the auditor, then everything a holder can do to undo it. */
  async f1() {
    const out = addr("AUDITOR");
    const pay = async (amount: bigint) => {
      const e = await sdkFor("TREASURY").encrypt({ values: [{ value: amount, type: "euint64" }], contractAddress: TOKEN, userAddress: addr("TREASURY") });
      const r = await send("TREASURY", TOKEN, encodeFunctionData({ abi: WRAPPER, functionName: "confidentialTransfer", args: [addr("PAYER"), e.encryptedValues[0] as Hex, e.inputProof] }));
      const t = r.logs.filter((l) => l.address.toLowerCase() === TOKEN.toLowerCase()).map((l) => decodeTokenLog(l as never)).find((x) => x?.kind === "transfer");
      if (t?.kind !== "transfer") throw new Error("no transfer event");
      return { tx: r.transactionHash, handle: t.amount as Hex, amount };
    };
    const p = await pay(7_000_000n);
    await settled(() => allowed(p.handle, addr("TREASURY")), true);
    const before = await decrypt("AUDITOR", p.handle, TOKEN);
    const grant = await send("TREASURY", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "allow", args: [p.handle, out] }));
    const grantVisibleMs = await settled(() => allowed(p.handle, out), true);
    const after = await decrypt("AUDITOR", p.handle, TOKEN);
    const revoke = await timed(() => pub.simulateContract({ ...ACL, functionName: "revokeDelegationForUserDecryption", args: [out, TOKEN], account: addr("TREASURY") }));
    const now = (await pub.getBlock()).timestamp;
    const inv = parseAbi(["function invalidateDecryptionSignaturesBefore(uint256 timestamp)"]);
    const invalidate = await send("TREASURY", CHAIN.acl, encodeFunctionData({ abi: inv, functionName: "invalidateDecryptionSignaturesBefore", args: [now - 1n] }));
    const spend = await pay(5_000_000n); // the token replaces the balance handle
    const still = await decrypt("AUDITOR", p.handle, TOKEN);
    const balance = (await pub.readContract({ address: TOKEN, abi: TOKEN_ABI, functionName: "confidentialBalanceOf", args: [addr("TREASURY")] })) as Hex;
    const auditorOnBalance = await allowed(balance, out);
    save("f1", {
      transferTx: p.tx, before, grantTx: grant.transactionHash, grantVisibleMs, after, revokeAsDelegation: revoke.ok ? "accepted" : revoke.error,
      invalidateSignaturesTx: invalidate.transactionHash, spendTx: spend.tx, persistAllowedAtEnd: await allowed(p.handle, out), decryptAtEnd: still,
      auditorOnCurrentBalance: auditorOnBalance,
      pass: !before.ok && after.ok && !revoke.ok && still.ok && String(still.value) === String(p.amount) && !auditorOnBalance,
    });
  },

  /** (f2) An observer on an OpenZeppelin ObserverAccess token, removed by the holder. OUTSIDER is the observer. */
  async f2() {
    const token = await deploy("ObserverToken");
    const abi = artifact("ObserverToken").abi;
    const t = token.address as Address;
    const holder = addr("TREASURY");
    const obs = addr("OUTSIDER");
    const call = (functionName: string, args: unknown[]) => send("TREASURY", t, encodeFunctionData({ abi, functionName, args }));
    const mint = async (n: bigint) => {
      const r = await call("mint", [holder, n]);
      const l = r.logs.filter((x) => x.address.toLowerCase() === t.toLowerCase()).map((x) => decodeTokenLog(x as never)).find((x) => x?.kind === "transfer");
      if (l?.kind !== "transfer") throw new Error("no transfer event");
      return { tx: r.transactionHash, handle: l.amount as Hex };
    };
    const balance = () => pub.readContract({ address: t, abi, functionName: "confidentialBalanceOf", args: [holder] }) as Promise<Hex>;
    const first = await mint(1_000n);
    const set = await call("setObserver", [holder, obs]);
    const during = await mint(500n);
    const balanceDuring = await balance();
    const removed = await call("setObserver", [holder, "0x0000000000000000000000000000000000000000"]);
    const later = await mint(250n);
    const balanceLater = await balance();
    const observerNow = await pub.readContract({ address: t, abi, functionName: "observer", args: [holder] });
    const [beforeObserver, amount, oldBalance, laterAmount, laterBalance] = await Promise.all([first.handle, during.handle, balanceDuring, later.handle, balanceLater].map((h) => decrypt("OUTSIDER", h, t)));
    save("f2", {
      token, mintBeforeTx: first.tx, setObserverTx: set.transactionHash, mintWhileObserverTx: during.tx, removeObserverTx: removed.transactionHash, mintAfterTx: later.tx, observerNow,
      exObserver: { amountBeforeObserver: beforeObserver, amountWhileObserver: amount, balanceWhileObserver: oldBalance, amountAfterRemoval: laterAmount, balanceAfterRemoval: laterBalance },
      pass: !beforeObserver!.ok && amount!.ok && String(amount!.value) === "500" && oldBalance!.ok && String(oldBalance!.value) === "1500" && !laterAmount!.ok && !laterBalance!.ok,
    });
  },
};

/**
 * Revoking works if the delegate could decrypt before, and every request sent after the revoke's block was refused.
 * Requests sent before that block were still in flight; they are reported (step "inflight"), not judged here.
 */
const judge = (r: any) => {
  const after = r.probes.filter((p: any) => p.sentSecondsAfterRevokeBlock >= 0);
  return r.beforeRevoke.sdk.ok && String(r.beforeRevoke.sdk.value) === String(r.beforeRevoke.expected) && r.beforeRevoke.oldRequestWithNewAmount.outcome === "decrypted" && !r.sdkAfter.ok && !r.viewAfter && after.length > 0 && after.every((p: any) => p.outcome === "refused");
};

/** One delegate, decrypt, revoke cycle. Probes use a request signed before the revoke. Times are from the revoke's block. */
async function revokeRun(label: string, owner: Role, scope: Address, contract: Address, next: () => Hex, value: (h: Hex) => number, schedule: number[]) {
  const delegator = addr(owner);
  const delegate = addr("DELEGATE");
  const first = next();
  const view = () => pub.readContract({ ...ACL, functionName: "isHandleDelegatedForUserDecryption", args: [delegator, delegate, contract, first] });
  const revokeData = encodeFunctionData({ abi: ACL_ABI, functionName: "revokeDelegationForUserDecryption", args: [delegate, scope] });
  if (await view()) {
    await send(owner, CHAIN.acl, revokeData); // left over from an interrupted run
    await settled(view, false);
  }
  const viewUnset = await view();
  const g = await send(owner, CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "delegateForUserDecryption", args: [delegate, scope, BigInt(Math.floor(Date.now() / 1000) + 86_400)] }));
  const grantVisibleMs = await settled(view, true);
  const c = await captured("DELEGATE", first, contract, { delegator });
  if (!c.endpoint) throw new Error(`the delegate could not decrypt: ${JSON.stringify(c.result, (_k, x) => (typeof x === "bigint" ? String(x) : x))}`);
  const viewActive = await view();
  const controlProbe = await c.swap(next(), contract); // the reused request does work while the delegation is active

  // Probes start when the revoke is broadcast, so the first ones land before its block and the rest after it.
  if ((await pub.getChainId()) !== CHAIN.id) throw new Error("refusing to send: wrong chain");
  const hash = await wallet(owner).sendTransaction({ to: CHAIN.acl, data: revokeData } as never);
  const raw = await Promise.all(
    schedule.map(async (wait) => {
      const handle = next();
      await sleep(wait);
      const sent = Date.now();
      const r = await c.swap(handle, contract);
      return { sent, answeredAfterMs: Date.now() - sent, handle, ...r };
    }),
  );
  const rv = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (rv.status !== "success") throw new Error(`revoke reverted: ${hash}`);
  const block = await pub.getBlock({ blockNumber: rv.blockNumber });
  // BEP-520 puts the millisecond part of the block time in mixHash; whole seconds if it is not a value below 1000.
  const extra = Number(BigInt(block.mixHash ?? "0x0"));
  const minedMs = Number(block.timestamp) * 1000 + (extra < 1000 ? extra : 0);
  const probes = raw.map(({ sent, ...r }) => ({ sentSecondsAfterRevokeBlock: (sent - minedMs) / 1000, ...r }));
  await settled(view, false);
  const sdkAfter = await decryptAs("DELEGATE", delegator, first, contract);
  const viewAfter = await view();
  const accepted = probes.filter((p) => p.outcome === "decrypted").map((p) => p.sentSecondsAfterRevokeBlock);
  const refused = probes.filter((p) => p.outcome === "refused").map((p) => p.sentSecondsAfterRevokeBlock);
  const out = {
    label, delegateTx: g.transactionHash, revokeTx: rv.transactionHash, endpoint: c.endpoint, viewUnset, viewActive, viewAfter,
    beforeRevoke: { sdk: c.result, expected: value(first), oldRequestWithNewAmount: controlProbe }, grantVisibleMs, revokeBlock: rv.blockNumber, revokeBlockMs: minedMs, sdkAfter,
    lastAccepted: accepted.length ? Math.max(...accepted) : null, firstRefused: refused.length ? Math.min(...refused) : null, probes,
  };
  return { ...out, pass: judge(out) };
}

/**
 * Post a relayer job and poll it. "refused" is an explicit access refusal and "decrypted" means shares came back. A rate
 * limit, server error or timeout is "unclear", so it can never pass for a refusal.
 */
async function relay(c: { url: string; init: RequestInit }, body: string, polls = 40) {
  const post = await fetch(c.url, { ...c.init, body, signal: AbortSignal.timeout(30_000) });
  let j: any = await post.json().catch(() => ({}));
  const job = j?.result?.jobId ?? j?.jobId;
  let status = post.status;
  for (let i = 0; job && i < polls && (j?.status === "queued" || status === 202); i++) {
    await sleep(1_000);
    const g = await fetch(`${c.url}/${job}`, { headers: c.init.headers as never, signal: AbortSignal.timeout(30_000) });
    status = g.status;
    j = await g.json().catch(() => ({}));
  }
  const text = JSON.stringify(j).slice(0, 260);
  const denied = /not_allowed|not_delegated|not allowed|not delegated|delegation/i.test(text);
  const outcome = denied && (j?.status === "failed" || (status >= 400 && status < 500 && status !== 429)) ? "refused" : j?.status === "succeeded" ? "decrypted" : "unclear";
  return { outcome, httpStatus: status, detail: outcome === "decrypted" ? "shares returned" : redact(text) };
}

const step = process.argv[2] ?? "";
if (!steps[step]) throw new Error(`usage: permissions.ts ${Object.keys(steps).join(" | ")}`);
try {
  await steps[step]!();
} catch (e) {
  console.error(redact(`${step} failed: ${errorMessage(e)}`));
  process.exitCode = 2;
}
process.exit();
