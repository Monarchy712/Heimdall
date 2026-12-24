import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeDeployData, encodeFunctionData, http, keccak256, parseAbi, type Abi, type Address, type TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheChain } from "@zama-fhe/sdk/chains";
import { node } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import { KEEP_EXPOSED } from "../core/fix.js";
import { ACL_ABI, decodeTokenLog } from "./abi.js";
import { CHAIN } from "./chains.js";
import { redact, registerSecret, rpcUrlFromEnv, UsageError } from "./env.js";
import { errorMessage } from "./log.js";
import type { Hex } from "./rpc.js";

/**
 * Everything that signs or decrypts: transactions on chain 97 from the throwaway wallets in .env, and decryption
 * requests. Nothing here is needed to scan or verify. Call loadDotEnv first.
 */
const url = () => {
  rpcUrlFromEnv(); // registers the first URL as a secret too
  return rpcUrlFromEnv(process.env.RPC_BSC_TESTNET_2 ? "RPC_BSC_TESTNET_2" : "RPC_BSC_TESTNET");
};
const transport = () => http(url(), { retryCount: 5, retryDelay: 500, timeout: 30_000 });
let client: ReturnType<typeof makeClient> | undefined;
const makeClient = () => createPublicClient({ chain: CHAIN.viem, transport: transport(), pollingInterval: 700 });
export const pub = () => (client ??= makeClient());

export const keyVar = (name: string) => `HEIMDALL_TEST_KEY_${name}`;
export function account(name: string) {
  const key = process.env[keyVar(name)] as Hex | undefined;
  if (!key) throw new UsageError(`no test wallet called ${name}; run: npm run heimdall -- wallets init`);
  registerSecret(key);
  return privateKeyToAccount(key);
}
export const addressOf = (name: string): Address => account(name).address;
const wallet = (name: string) => createWalletClient({ account: account(name), chain: CHAIN.viem, transport: transport() });

export async function requireTestnet(): Promise<void> {
  const id = await pub().getChainId();
  if (id !== CHAIN.id) throw new Error(`refusing to send: chain ${id} is not ${CHAIN.id}`);
}
/** The demo treasury that stays exposed is finished: nothing may be sent from it again (ADR-013). Others are kept for one use. */
export function refuseReserved(sender: string, seed = "data/seed.json"): void {
  if (KEEP_EXPOSED.includes(sender.toLowerCase())) throw new Error("refusing to send: SHOWCASE stays as it is");
  const all = existsSync(seed) ? (JSON.parse(readFileSync(seed, "utf8")) as Record<string, { address: string; reserved?: string }>) : {};
  for (const [name, t] of Object.entries(all)) if (t.reserved && t.address.toLowerCase() === sender.toLowerCase()) throw new Error(`refusing to send: ${name} is kept for ${t.reserved}`);
}
/** Broadcast without waiting. Refuses any chain but 97. */
export async function broadcast(from: string, to: Address | null, data: Hex, value = 0n, gas?: bigint): Promise<Hex> {
  refuseReserved(addressOf(from));
  await requireTestnet();
  return wallet(from).sendTransaction({ to, data, value, ...(gas ? { gas } : {}) } as never);
}
/** The only way this project sends a transaction. With `gas` set, a revert is returned instead of thrown. */
export async function send(from: string, to: Address | null, data: Hex, value = 0n, gas?: bigint): Promise<TransactionReceipt> {
  const hash = await broadcast(from, to, data, value, gas);
  const receipt = await pub().waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== "success" && !gas) throw new Error(`transaction reverted: ${hash}`);
  return receipt;
}

export const artifact = (name: string) => {
  const path = `out/${name}.sol/${name}.json`;
  if (!existsSync(path)) throw new UsageError(`${path} is missing; run: forge build`);
  return JSON.parse(readFileSync(path, "utf8")) as { abi: Abi; bytecode: { object: Hex }; deployedBytecode: { object: Hex } };
};
export async function deploy(from: string, name: string, args: readonly unknown[] = []) {
  const { abi, bytecode } = artifact(name);
  const r = await send(from, null, encodeDeployData({ abi, bytecode: bytecode.object, args }));
  if (!r.contractAddress) throw new Error(`${name} was not deployed`);
  const code = await pub().getCode({ address: r.contractAddress, blockNumber: r.blockNumber });
  return { address: r.contractAddress, tx: r.transactionHash, block: Number(r.blockNumber), gas: r.gasUsed, codeHash: keccak256(code ?? "0x") };
}

/** Several ACL calls in one transaction. */
export const aclCalls = (from: string, calls: { functionName: "allow" | "allowForDecryption" | "delegateForUserDecryption" | "revokeDelegationForUserDecryption"; args: readonly unknown[] }[]) =>
  send(from, CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "multicall", args: [calls.map((c) => encodeFunctionData({ abi: ACL_ABI, functionName: c.functionName, args: c.args } as never))] }));

/**
 * Zama's public encryption files (4.6 MB, the key's ID is in the URL) are kept in .cache, because every new SDK instance
 * downloads them again. They only matter for making test payments. A wrong file makes the network refuse the proof.
 */
const KEY_FILE = /^https:\/\/[^/]+\.amazonaws\.com\/PUB-p\d+\/(PublicKey|CRS)\/[0-9a-f]{64}$/;
function cacheKeyFiles() {
  const real = globalThis.fetch;
  if ((real as { heimdall?: true }).heimdall) return;
  const cached = async (u: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const link = String((u as Request)?.url ?? u);
    if (!KEY_FILE.test(link) || (init?.method ?? "GET") !== "GET") return real(u, init);
    const file = `.cache/zama/${link.split("/").slice(-2).join("-")}`;
    if (existsSync(file)) return new Response(readFileSync(file));
    const r = await real(u, init);
    if (!r.ok) return r;
    const body = Buffer.from(await r.arrayBuffer());
    if (Number(r.headers.get("content-length") ?? body.length) !== body.length) throw new Error("a Zama key file arrived incomplete");
    mkdirSync(".cache/zama", { recursive: true });
    writeFileSync(`${file}.tmp`, body);
    renameSync(`${file}.tmp`, file);
    return new Response(body);
  };
  globalThis.fetch = Object.assign(cached, { heimdall: true as const }) as typeof fetch;
}

/** A new SDK instance with empty storage, so no cached value or permit can make a decrypt look successful. */
export function sdkFor(name: string): ZamaSDK {
  const chain = { ...fheChain, network: url() };
  return new ZamaSDK(createConfig({ chains: [chain], publicClient: pub() as never, walletClient: wallet(name) as never, relayers: { [chain.id]: node() } as never, storage: new MemoryStorage(), telemetry: "off" }));
}
/** Encrypt amounts for confidential transfers of one token. One proof covers all of them. `user` is whoever calls the token. */
export async function encrypt(name: string, contract: Address, values: bigint[], user = addressOf(name)) {
  cacheKeyFiles();
  const e = await sdkFor(name).encrypt({ values: values.map((value) => ({ value, type: "euint64" as const })), contractAddress: contract, userAddress: user });
  return { handles: e.encryptedValues as Hex[], proof: e.inputProof };
}
const TRANSFER = parseAbi(["function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)"]);
/** The amounts of the transfer events that `token` emitted in a transaction. */
export const amountsIn = (r: TransactionReceipt, token: Address): Hex[] =>
  r.logs.filter((l) => l.address.toLowerCase() === token.toLowerCase()).map((l) => decodeTokenLog(l as never)).flatMap((x) => (x?.kind === "transfer" ? [x.amount as Hex] : []));
export interface Payment {
  amount: bigint;
  handle: Hex;
  tx: Hex;
  block: number;
  gas: bigint;
}
/** Confidential transfers, one transaction each. `out` holds what was paid, also if one of them fails: a second try goes on after it. */
export async function pay(from: string, token: Address, to: Address, values: bigint[], out: Payment[] = []): Promise<Payment[]> {
  const left = values.slice(out.length);
  const e = await encrypt(from, token, left);
  for (const [k, amount] of left.entries()) {
    const r = await send(from, token, encodeFunctionData({ abi: TRANSFER, functionName: "confidentialTransfer", args: [to, e.handles[k]!, e.proof] }));
    const [handle] = amountsIn(r, token);
    if (!handle) throw new Error(`no transfer event in ${r.transactionHash}`);
    out.push({ amount, handle, tx: r.transactionHash, block: Number(r.blockNumber), gas: r.gasUsed });
  }
  return out;
}

export type Timed<T> = { ok: true; value: T; ms: number } | { ok: false; error: string; ms: number };
export async function timed<T>(f: () => Promise<T>): Promise<Timed<T>> {
  const t = Date.now();
  try {
    return { ok: true, value: await f(), ms: Date.now() - t };
  } catch (e) {
    const inner = (e as Error).cause ? ` (${errorMessage((e as Error).cause).slice(0, 220)})` : "";
    return { ok: false, error: `${(e as Error).name}: ${errorMessage(e).slice(0, 220)}${inner}`, ms: Date.now() - t };
  }
}
/** Ask for a value through the SDK as one of our wallets, for itself or for a `delegator`. */
export const decrypt = (name: string, handle: Hex, contract: Address, delegator?: Address) =>
  timed(async () => {
    const input = [{ encryptedValue: handle, contractAddress: contract }];
    const d = sdkFor(name).decryption;
    return (delegator ? await d.delegatedDecryptValues(input, delegator) : await d.decryptValues(input))[handle];
  });

/** Several amounts at once, as one of our wallets. It throws if one of them cannot be read. */
export async function readAll(name: string, handles: Hex[], contract: Address): Promise<bigint[]> {
  const out = (await sdkFor(name).decryption.decryptValues(handles.map((h) => ({ encryptedValue: h, contractAddress: contract })))) as Record<Hex, unknown>;
  return handles.map((h) => BigInt(out[h] as bigint));
}

/**
 * Decrypt through the SDK while recording the signed relayer request, so it can be sent again with other amounts.
 * The signature covers contracts, key and time window, not the amounts. This bypasses the SDK's own checks, so a refusal
 * is the network's answer.
 */
export async function captured(name: string, handle: Hex, contract: Address, o: { contracts?: Address[]; delegator?: Address } = {}) {
  const sdk = sdkFor(name);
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

export const allowed = (h: Hex, a: Address) => pub().readContract({ address: CHAIN.acl, abi: ACL_ABI, functionName: "persistAllowed", args: [h, a] });
/** RPC nodes can lag behind each other, so wait until a write shows in 6 reads in a row. Returns the wait in ms. */
export async function settled(read: () => Promise<boolean>, want: boolean) {
  const t = Date.now();
  for (let same = 0; same < 6; ) {
    same = (await read()) === want ? same + 1 : 0;
    if (Date.now() - t > 60_000) throw new Error(`the RPC did not show the change (${want}) within 60 s`);
    if (same < 6) await sleep(150);
  }
  return Date.now() - t;
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
