/**
 * P1 permission spike, live on chain 97. Each step saves its evidence to reports/p1-permissions.json, so a failed run
 * continues where it stopped.
 *   npx tsx cli/spikes/permissions.ts preflight | setup | a | b | c | d | e | f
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
    const swap = (h: Hex, c: Address) => {
      if (!req) throw new Error("no relayer request was recorded");
      return relay(req, JSON.stringify({ ...JSON.parse(String(req.init.body)), handleContractPairs: [{ handle: h, contractAddress: c }] }));
    };
    return { result, swap, endpoint: req ? new URL(req.url).pathname : null, fields: req ? Object.keys(JSON.parse(String(req.init.body))) : [] };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const allowed = (h: Hex, a: Address) => pub.readContract({ ...ACL, functionName: "persistAllowed", args: [h, a] });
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

  /** (e) Delegate, decrypt, revoke, then try again: through the SDK, and by sending the old permit to the relayer. */
  async e() {
    const { payments } = need("setup");
    const delegator = addr("TREASURY");
    const runs = [];
    for (const [label, contract, before, fresh] of [["one contract", TOKEN, payments[0], payments[1]], ["wildcard", WILDCARD, payments[2], payments[3]]] as [string, Address, any, any][]) {
      const expiry = BigInt(Math.floor(Date.now() / 1000) + 86_400);
      const view = () => pub.readContract({ ...ACL, functionName: "isHandleDelegatedForUserDecryption", args: [delegator, addr("DELEGATE"), TOKEN, before.handle] });
      const g = await send("TREASURY", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "delegateForUserDecryption", args: [addr("DELEGATE"), contract, expiry] }));

      // Record the signed relayer request of the successful decrypt, to send it again after the revoke.
      const realFetch = globalThis.fetch;
      let captured: { url: string; init: RequestInit } | undefined;
      globalThis.fetch = (async (u: any, init?: RequestInit) => {
        if (init?.method === "POST" && String(u?.url ?? u).includes("delegated-user-decrypt")) captured = { url: String(u?.url ?? u), init: { ...init } };
        return realFetch(u, init);
      }) as typeof fetch;
      const t0 = Date.now();
      const works = await decryptAs("DELEGATE", delegator, before.handle, TOKEN);
      globalThis.fetch = realFetch;
      const viewBefore = await view();

      const rv = await send("TREASURY", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "revokeDelegationForUserDecryption", args: [addr("DELEGATE"), contract] }));
      const revokedAt = Date.now();
      const sdkAfter = await decryptAs("DELEGATE", delegator, before.handle, TOKEN);

      // The permit does not name the amounts, so the old signature is sent with an amount never decrypted before.
      const attempts = [];
      if (captured) {
        const body = JSON.parse(String(captured.init.body));
        body.handleContractPairs = [{ handle: fresh.handle, contractAddress: TOKEN }];
        for (const wait of [0, 5_000, 10_000, 15_000, 30_000]) {
          await sleep(wait);
          attempts.push({ secondsAfterRevoke: Math.round((Date.now() - revokedAt) / 1000), ...(await relay(captured, JSON.stringify(body))) });
          if (attempts.slice(-2).filter((x) => x.outcome === "refused").length === 2) break;
        }
      }
      runs.push({ label, delegateTx: g.transactionHash, works, expected: before.amount, delegateToDecryptMs: Date.now() - t0, viewBefore, revokeTx: rv.transactionHash, viewAfter: await view(), sdkAfter, oldPermitAfterRevoke: attempts });
      save("e", { runs });
    }
    save("e", { runs, pass: runs.every((r) => r.works.ok && String(r.works.value) === String(r.expected) && !r.sdkAfter.ok && r.oldPermitAfterRevoke.at(-1)?.outcome === "refused") });
  },

  /** (f) A direct allow() to an outsider, then everything a holder can do to undo it. */
  async f() {
    need("e");
    const p = need("setup").payments[4];
    const out = addr("OUTSIDER");
    const before = await decrypt("OUTSIDER", p.handle, TOKEN);
    const grant = await send("TREASURY", CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "allow", args: [p.handle, out] }));
    const after = await decrypt("OUTSIDER", p.handle, TOKEN);
    const revoke = await timed(() => pub.simulateContract({ ...ACL, functionName: "revokeDelegationForUserDecryption", args: [out, TOKEN], account: addr("TREASURY") }));
    const now = (await pub.getBlock()).timestamp;
    const inv = parseAbi(["function invalidateDecryptionSignaturesBefore(uint256 timestamp)"]);
    const invalidate = await send("TREASURY", CHAIN.acl, encodeFunctionData({ abi: inv, functionName: "invalidateDecryptionSignaturesBefore", args: [now - 1n] }));
    // Spend the balance so the token replaces its balance handle.
    const e = await sdkFor("TREASURY").encrypt({ values: [{ value: 5_000_000n, type: "euint64" }], contractAddress: TOKEN, userAddress: addr("TREASURY") });
    const spend = await send("TREASURY", TOKEN, encodeFunctionData({ abi: WRAPPER, functionName: "confidentialTransfer", args: [addr("PAYER"), e.encryptedValues[0] as Hex, e.inputProof] }));
    const still = await decrypt("OUTSIDER", p.handle, TOKEN);
    const balance = (await pub.readContract({ address: TOKEN, abi: TOKEN_ABI, functionName: "confidentialBalanceOf", args: [addr("TREASURY")] })) as Hex;
    save("f", {
      transferTx: p.tx, before, grantTx: grant.transactionHash, after, revokeAsDelegation: revoke.ok ? "accepted" : revoke.error,
      invalidateSignaturesTx: invalidate.transactionHash, spendTx: spend.transactionHash, persistAllowedAtEnd: await allowed(p.handle, out), decryptAtEnd: still,
      outsiderOnCurrentBalance: await allowed(balance, out),
      pass: !before.ok && after.ok && still.ok && String(still.value) === String(p.amount),
    });
  },
};

/** Post a relayer job and poll it. "refused" is an explicit failure; "decrypted" means shares came back. */
async function relay(c: { url: string; init: RequestInit }, body: string) {
  const post = await fetch(c.url, { ...c.init, body, signal: AbortSignal.timeout(30_000) });
  let j: any = await post.json().catch(() => ({}));
  const job = j?.result?.jobId ?? j?.jobId;
  let status = post.status;
  for (let i = 0; job && i < 20 && (j?.status === "queued" || status === 202); i++) {
    await sleep(2_000);
    const g = await fetch(`${c.url}/${job}`, { headers: c.init.headers as never, signal: AbortSignal.timeout(30_000) });
    status = g.status;
    j = await g.json().catch(() => ({}));
  }
  const text = JSON.stringify(j).slice(0, 260);
  const outcome = status >= 400 || j?.status === "failed" ? "refused" : j?.status === "succeeded" ? "decrypted" : "unclear";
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
