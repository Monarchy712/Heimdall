import { describe, expect, it } from "vitest";
import { fetchLogsAdaptive, isFatal, isMissingHistory, isRangeError, isRateLimit, newFetcherState } from "../lib/logs.js";
import { fetchLogsParallel, StallError } from "../lib/parallel.js";
import type { LogFilter, RawLog } from "../lib/rpc.js";
import { ACL, mkLog, mockChain } from "./mockchain.js";

const filter: LogFilter = { address: ACL, topics: [] };
const logs = Array.from({ length: 1000 }, (_, i) => mkLog(BigInt(i)));
const blocks = (ls: RawLog[]) => ls.map((l) => Number(BigInt(l.blockNumber)));
const range = (n: number) => [...Array(n).keys()];

describe("fetchLogsAdaptive", () => {
  it("uses one call when the full range is allowed", async () => {
    const rpc = mockChain(logs);
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, newFetcherState());
    expect(r.logs).toHaveLength(1000);
    expect(rpc.calls).toEqual([[0n, 999n]]);
  });

  it("halves on range errors, covers every block once, then reuses the learned size", async () => {
    const st = newFetcherState();
    const rpc = mockChain(logs, { maxRange: 100n });
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, st);
    expect(blocks(r.logs)).toEqual(range(1000));
    const failures = st.failures;
    await fetchLogsAdaptive(rpc, filter, 0n, 999n, st);
    expect(st.failures).toBe(failures);
  });

  it("backs off on rate limits instead of halving", async () => {
    const rpc = mockChain(logs);
    const inner = rpc.getLogs;
    let n = 0;
    rpc.getLogs = async (f, a, b) => {
      if (n++ < 2) throw Object.assign(new Error("Too Many Requests"), { status: 429 });
      return inner(f, a, b);
    };
    const sleeps: number[] = [];
    const st = newFetcherState();
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, st, { sleep: async (ms) => void sleeps.push(ms) });
    expect(r.logs).toHaveLength(1000);
    expect(sleeps).toHaveLength(2);
    expect(st.knownGood).toBe(1000n);
  });

  it("retries a pruned answer at the same range, and succeeds once the endpoint recovers", async () => {
    const rpc = mockChain(logs);
    const inner = rpc.getLogs;
    let n = 0;
    rpc.getLogs = async (f, a, b) => {
      if (n++ < 3) throw new Error("pruned history unavailable: requested 1, earliest available 2");
      return inner(f, a, b);
    };
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, newFetcherState(), { sleep: async () => {} });
    expect(r.logs).toHaveLength(1000);
    expect(rpc.calls).toEqual([[0n, 999n]]); // never halved
  });

  it("waits out a gateway that has no history for 20 seconds", async () => {
    const rpc = mockChain(logs);
    const inner = rpc.getLogs;
    let clock = 0;
    rpc.getLogs = async (f, a, b) => {
      if (clock < 20_000) throw new Error("pruned history unavailable");
      return inner(f, a, b);
    };
    const r = await fetchLogsAdaptive(rpc, filter, 0n, 999n, newFetcherState(), { maxRetries: 8, sleep: async (ms) => void (clock += ms) });
    expect(r.logs).toHaveLength(1000);
    expect(clock).toBeLessThan(40_000);
  });

  it("a limit that passes by itself is not final, also if the message recommends a personal token", () => {
    expect(isFatal("Request exceeds defined limit. | Rate limit exceeded. To obtain higher limits, please request a personal token or a dedicated node")).toBe(false);
    expect(isFatal("Archive requests require a personal token")).toBe(true);
    expect(isFatal("it has no free requests left for 179 minutes")).toBe(true);
  });

  it("throws, rather than returning nothing, when the history never comes back", async () => {
    const rpc = mockChain(logs, { prunedBelow: 900n });
    await expect(fetchLogsAdaptive(rpc, filter, 0n, 999n, newFetcherState(), { sleep: async () => {} })).rejects.toThrow(/pruned/);
  });

  it("classifies errors seen on BSC testnet endpoints", () => {
    expect(isRangeError("query exceeds max block range 10000")).toBe(true);
    expect(isRangeError("ranges over 100 blocks are not supported on free plan")).toBe(true);
    expect(isRateLimit("Too Many Requests")).toBe(true);
    expect(isMissingHistory("pruned history unavailable: requested 1, earliest available 2")).toBe(true);
    expect(isMissingHistory("missing trie node")).toBe(true);
    expect(isMissingHistory("query exceeds max block range 10000")).toBe(false);
  });
});

describe("fetchLogsParallel", () => {
  it("returns logs in block order with a contiguous range ledger", async () => {
    const r = await fetchLogsParallel(mockChain(logs, { maxRange: 100n }), filter, 0n, 999n, newFetcherState());
    expect(blocks(r.logs)).toEqual(range(1000));
    expect(r.ledger[0]?.from).toBe(0n);
    expect(r.ledger.at(-1)?.to).toBe(999n);
    for (let i = 1; i < r.ledger.length; i++) expect(r.ledger[i]?.from).toBe((r.ledger[i - 1]?.to ?? 0n) + 1n);
  });

  it("serves repeated windows from the cache", async () => {
    const store = new Map<string, RawLog[]>();
    const cache = { get: (a: bigint, b: bigint) => store.get(`${a}-${b}`), put: (a: bigint, b: bigint, l: RawLog[]) => void store.set(`${a}-${b}`, l) };
    const rpc = mockChain(logs, { maxRange: 100n });
    const st = newFetcherState();
    await fetchLogsParallel(rpc, filter, 0n, 999n, st, { cache });
    const calls = st.calls;
    const again = await fetchLogsParallel(rpc, filter, 0n, 999n, st, { cache });
    expect(st.calls).toBe(calls);
    expect(blocks(again.logs)).toEqual(range(1000));
  });

  it("raises StallError when nothing completes", async () => {
    const rpc = mockChain(logs);
    rpc.getLogs = async () => {
      throw new Error("connection reset");
    };
    const st = newFetcherState();
    st.knownGood = 1_000n;
    await expect(fetchLogsParallel(rpc, filter, 0n, 999n, st, { sleep: async () => {}, stallMs: 0 })).rejects.toBeInstanceOf(StallError);
  });
});
