// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/rpc.ts
import { createPublicClient, http } from "viem";
import type { Chain } from "viem";
import { CHAIN } from "./chains.js";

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
  address?: Hex;
  /** topics[0] may be a list of event selectors (OR). */
  topics: (Hex | Hex[] | null)[];
}

export interface BlockHeader {
  number: bigint;
  hash: Hex;
  timestamp: bigint;
}

/** The read-only RPC surface Heimdall uses. Tests supply a mock. */
export interface Rpc {
  chainId(): Promise<number>;
  blockNumber(tag: "latest" | "finalized"): Promise<bigint>;
  getBlockHeader(n: bigint): Promise<BlockHeader>;
  getLogs(filter: LogFilter, fromBlock: bigint, toBlock: bigint): Promise<RawLog[]>;
  call(to: Hex, data: Hex, block: bigint | "latest"): Promise<Hex>;
  getCode(addr: Hex, block: bigint | "latest"): Promise<Hex>;
}

const toQ = (n: bigint) => `0x${n.toString(16)}` as Hex;
const blk = (b: bigint | "latest") => (b === "latest" ? "latest" : toQ(b));

/** Read-only JSON-RPC client over viem's HTTP transport. Never logs the URL. */
export function makeRpc(url: string, chain: Chain = CHAIN.viem): Rpc {
  const client = createPublicClient({
    chain,
    transport: http(url, { retryCount: 4, retryDelay: 400, timeout: 60_000, batch: { batchSize: 50 } }),
  });
  const req = <T>(method: string, params: unknown[]): Promise<T> =>
    client.request({ method: method as never, params: params as never }) as Promise<T>;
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
      return req<RawLog[]>("eth_getLogs", [{ ...(filter.address ? { address: filter.address } : {}), topics: filter.topics, fromBlock: toQ(fromBlock), toBlock: toQ(toBlock) }]);
    },
    async call(to, data, block) {
      return req<Hex>("eth_call", [{ to, data }, blk(block)]);
    },
    async getCode(addr, block) {
      return req<Hex>("eth_getCode", [addr, blk(block)]);
    },
  };
}
