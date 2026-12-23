// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/rpc.ts
import { createPublicClient, http } from "viem";
import type { Chain } from "viem";
import { CHAIN } from "./chains.js";
import { onlyAsked } from "./slim.js";

export type Hex = `0x${string}`;

export interface RawLog {
  address: Hex;
  topics: Hex[];
  data: Hex;
  blockNumber: Hex;
  blockHash: Hex;
  transactionHash: Hex;
  transactionIndex: Hex;
  logIndex: Hex;
  removed?: boolean;
  /** returned by newer nodes; equals the block header timestamp */
  blockTimestamp?: Hex;
}

export interface LogFilter {
  /** omitted: logs from every contract */
  address?: Hex | Hex[];
  /** topics[0] may be a list of event selectors (OR). */
  topics: (Hex | Hex[] | null)[];
}

export interface BlockHeader {
  number: bigint;
  hash: Hex;
  timestamp: bigint;
}

export interface Followed {
  seen: boolean;
  receipt: { ok: boolean; block: number; from: Hex; to: Hex | null; logs: RawLog[] } | null;
  /** its number among the sender's transactions */
  nonce?: number;
}

/** The read-only RPC surface Heimdall uses. Tests supply a mock. */
export interface Rpc {
  chainId(): Promise<number>;
  blockNumber(tag: "latest" | "finalized"): Promise<bigint>;
  getBlockHeader(n: bigint): Promise<BlockHeader>;
  getLogs(filter: LogFilter, fromBlock: bigint, toBlock: bigint): Promise<RawLog[]>;
  call(to: Hex, data: Hex, block: bigint | "latest"): Promise<Hex>;
  getCode(addr: Hex, block: bigint | "latest"): Promise<Hex>;
  /** Run creation code in an eth_call and return what it returns, without deploying anything. */
  run?(code: Hex, block: bigint | "latest"): Promise<Hex>;
  getReceipt?(hash: Hex): Promise<{ transactionHash: Hex; status: Hex; logs: RawLog[] }>;
  /** What a node knows about a transaction: its receipt if it is in a block, and whether it has seen it at all. */
  follow?(hash: Hex): Promise<Followed>;
  /** Try a call without sending it. null: it would work. Otherwise what the contract answers, "0x" if it says nothing. */
  simulate?(from: Hex, to: Hex, data: Hex): Promise<Hex | null>;
  /** how many transactions an account has sent; "pending" counts those that wait for a block */
  nonce?(account: Hex, tag: "latest" | "pending"): Promise<number>;
  /** what an account can pay fees with, in wei */
  balance?(account: Hex): Promise<bigint>;
  /** Every receipt of a block: a path to the logs that does not use the node's log index. */
  getBlockReceipts?(n: bigint): Promise<{ transactionHash: Hex; status: Hex; logs: RawLog[] }[]>;
}

const toQ = (n: bigint) => `0x${n.toString(16)}` as Hex;
const blk = (b: bigint | "latest") => (b === "latest" ? "latest" : toQ(b));

/**
 * viem waits as long as a "Retry-After" header says, without a limit. thirdweb answered 22,891 seconds when its free
 * requests of the day were used up, and the data job stood still. Above this limit the provider counts as unavailable.
 */
const LONGEST_WAIT_S = 15;
async function fetchOrGiveUp(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const r = await fetch(input, init);
  const after = r.headers.get("retry-after");
  if (!after) return r;
  const seconds = /^\s*\d+/.test(after) ? Number.parseInt(after, 10) : (Date.parse(after) - Date.now()) / 1000;
  if (!(seconds > LONGEST_WAIT_S)) return r;
  await r.body?.cancel().catch(() => {});
  throw new Error(`it has no free requests left for ${Math.ceil(seconds / 60)} minutes`);
}

/** Read-only JSON-RPC client over viem's HTTP transport. Never logs the URL. */
export function makeRpc(url: string, chain: Chain = CHAIN.viem, o: { retryCount?: number; timeout?: number; batchLogs?: boolean; logsPerSecond?: number; perSecond?: number } = {}): Rpc {
  const { batchLogs, logsPerSecond, perSecond, ...own } = o;
  /** Each question waits for its own moment, so that many at once do not run into the provider's limit. */
  const pace = (most?: number) => {
    let next = 0;
    return async () => {
      if (!most) return;
      const at = Math.max(Date.now(), next);
      next = at + 1_000 / most;
      if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
    };
  };
  const [turn, any] = [pace(logsPerSecond), pace(perSecond)];
  const options = { retryCount: 4, retryDelay: 400, timeout: 60_000, maxResponseBodySize: 128 * 1024 * 1024, fetchFn: fetchOrGiveUp, ...own };
  const batched = createPublicClient({ chain, transport: http(url, { ...options, batch: { batchSize: 50 } }) });
  // Large answers (logs, receipts, matrices) are not batched: together they would exceed response limits.
  const single = createPublicClient({ chain, transport: http(url, options) });
  const few = createPublicClient({ chain, transport: http(url, { ...options, batch: { batchSize: 25, wait: 5 } }) });
  const send = async <T>(client: typeof single, method: string, params: unknown[]): Promise<T> => {
    await any();
    return client.request({ method: method as never, params: params as never }) as Promise<T>;
  };
  const req = <T>(method: string, params: unknown[]): Promise<T> => send(batched, method, params);
  return {
    async chainId() {
      return Number(BigInt(await req<Hex>("eth_chainId", [])));
    },
    async blockNumber(tag) {
      const b = await req<{ number: Hex } | null>("eth_getBlockByNumber", [tag, false]);
      if (!b) throw new Error(`no ${tag} block`);
      return BigInt(b.number);
    },
    async getBlockHeader(n) {
      const b = await req<{ number: Hex; hash: Hex; timestamp: Hex } | null>("eth_getBlockByNumber", [toQ(n), false]);
      if (!b) throw new Error(`block ${n} not found`);
      return { number: BigInt(b.number), hash: b.hash, timestamp: BigInt(b.timestamp) };
    },
    async getLogs(filter, fromBlock, toBlock) {
      await turn();
      // The page asks many small questions about tokens. Together they are one request each 25, not 100 requests.
      return onlyAsked(await send<RawLog[]>(batchLogs && filter.topics.length ? few : single, "eth_getLogs", [{ ...(filter.address ? { address: filter.address } : {}), topics: filter.topics, fromBlock: toQ(fromBlock), toBlock: toQ(toBlock) }]), filter, fromBlock, toBlock);
    },
    async call(to, data, block) {
      // A multicall is large already. Fifty of them in one request exceed the body limit of some providers.
      return send<Hex>(data.length > 5_000 ? single : batched, "eth_call", [{ to, data }, blk(block)]);
    },
    async getCode(addr, block) {
      return req<Hex>("eth_getCode", [addr, blk(block)]);
    },
    async run(code, block) {
      return send<Hex>(single, "eth_call", [{ data: code }, blk(block)]);
    },
    async getReceipt(hash) {
      const r = await send<{ transactionHash: Hex; status: Hex; logs: RawLog[] } | null>(single, "eth_getTransactionReceipt", [hash]);
      if (!r) throw new Error(`receipt of ${hash} not found`);
      return r;
    },
    async follow(hash) {
      const [r, t] = await Promise.all([
        req<{ status: Hex; blockNumber: Hex; from: Hex; to: Hex | null; logs: RawLog[] } | null>("eth_getTransactionReceipt", [hash]),
        req<{ nonce?: Hex } | null>("eth_getTransactionByHash", [hash]),
      ]);
      return { seen: !!r || !!t, receipt: r && { ok: r.status === "0x1", block: Number(r.blockNumber), from: r.from, to: r.to, logs: r.logs }, ...(t?.nonce ? { nonce: Number(t.nonce) } : {}) };
    },
    async simulate(from, to, data) {
      try {
        await send<Hex>(single, "eth_call", [{ from, to, data }, "latest"]);
        return null;
      } catch (e) {
        // A revert carries the contract's own error. Everything else (a limit, a broken line) is no answer.
        for (let x = e as { data?: unknown; message?: unknown; cause?: unknown } | undefined; x; x = x.cause as typeof x) if (typeof x.data === "string" && /^0x/.test(x.data)) return x.data as Hex;
        if (/revert/i.test(String((e as Error).message))) return "0x";
        throw e;
      }
    },
    async balance(account) {
      return BigInt(await req<Hex>("eth_getBalance", [account, "latest"]));
    },
    async nonce(account, tag) {
      return Number(await req<Hex>("eth_getTransactionCount", [account, tag]));
    },
    async getBlockReceipts(n) {
      const r = await send<{ transactionHash: Hex; status: Hex; logs: RawLog[] }[] | null>(single, "eth_getBlockReceipts", [toQ(n)]);
      if (!r) throw new Error(`receipts of block ${n} not found`);
      return r;
    },
  };
}
