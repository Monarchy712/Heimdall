import { pad, toHex } from "viem";
import { TOPIC } from "../lib/abi.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";

export const ACL: Hex = "0x9adac873ae2f737af011f0778305cff0b220ac36";

export function mkLog(block: bigint, topics: Hex[] = [TOPIC.ALLOWED], data: Hex = "0x"): RawLog {
  const b = toHex(block);
  return { address: ACL, topics, data, blockNumber: b, blockHash: pad(b), transactionHash: pad(b), transactionIndex: "0x0", logIndex: "0x0" };
}

export interface MockOpts {
  head?: bigint;
  maxRange?: bigint;
  deployBlock?: bigint;
  /** the node only keeps history from here */
  prunedBelow?: bigint;
  /** how the pruned node answers old requests: an error, or silently empty results */
  pruneMode?: "error" | "silent";
}

/** A tiny in-memory chain, optionally backed by a pruned node. */
export function mockChain(logs: RawLog[], o: MockOpts = {}): Rpc & { calls: [bigint, bigint][] } {
  const head = o.head ?? 999n;
  const calls: [bigint, bigint][] = [];
  const pruned = (b: bigint) => o.prunedBelow !== undefined && b < o.prunedBelow;
  const refuse = () => {
    throw new Error("pruned history unavailable");
  };
  return {
    calls,
    chainId: async () => 97,
    blockNumber: async () => head,
    getBlockHeader: async (n) => ({ number: n, hash: pad(toHex(n)), timestamp: n }),
    call: async () => "0x",
    async getCode(_a, block) {
      const b = block === "latest" ? head : block;
      if (pruned(b)) return o.pruneMode === "silent" ? "0x" : refuse();
      return b >= (o.deployBlock ?? 0n) ? "0x6001" : "0x";
    },
    async getLogs(f, from, to) {
      calls.push([from, to]);
      if (o.maxRange !== undefined && to - from + 1n > o.maxRange) throw new Error("query exceeds max block range");
      if (pruned(from)) return o.pruneMode === "silent" ? [] : refuse();
      return logs.filter((l) => {
        const b = BigInt(l.blockNumber);
        return b >= from && b <= to && f.topics.every((t, i) => t === null || (Array.isArray(t) ? t.includes(l.topics[i] as Hex) : l.topics[i] === t));
      });
    },
  };
}
