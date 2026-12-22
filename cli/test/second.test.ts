import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { receipts, streamFrom, tokenStreams, wholeBlocks } from "../commands/second.js";
import { compareLists } from "../core/verify.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { ACL_STREAM, slim } from "../lib/windows.js";
import type { Hex, RawLog } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import { mkLog, mockChain } from "./mockchain.js";

const real: RawLog[] = [mkLog(5n), mkLog(6n), mkLog(7n)];
const hashes = real.map((l) => l.transactionHash);
const source = (badRounds: number): Source => {
  const asked = new Map<Hex, number>();
  const getReceipt = async (h: Hex) => {
    const n = asked.get(h) ?? 0;
    asked.set(h, n + 1);
    if (n < badRounds && h !== hashes[0]) throw new Error(`receipt of ${h} not found`);
    return { transactionHash: h, status: "0x1" as Hex, logs: real.filter((l) => l.transactionHash === h) };
  };
  return { name: "second", cache: mkdtempSync(join(tmpdir(), "heimdall-second-")), rpc: { getReceipt } } as unknown as Source;
};

describe("second event path", () => {
  it("waits out a spell of missing receipts, and does not ask twice for the ones it has", async () => {
    const s = source(2);
    const r = await receipts(s, hashes, { waitMs: 1 });
    expect(r.logs).toHaveLength(3);
    expect(r.calls).toBe(3 + 2 + 2);
    expect((await receipts(s, hashes)).calls).toBe(0);
  });
  it("gives up with the provider's error instead of returning a partial list", async () => {
    await expect(receipts(source(99), hashes, { rounds: 2, waitMs: 1 })).rejects.toThrow(/not found/);
  });
  it("finds an event that the tape lost", async () => {
    const { logs } = await receipts(source(0), hashes);
    expect(compareLists(real.slice(1).map(slim), logs, "receipts")).toEqual([expect.objectContaining({ rebuilt: "missing", block: 5 })]);
  });
  it("reads whole blocks through their receipts, and reports a provider that has none", async () => {
    const rpc = { getBlockReceipts: async (b: bigint) => [{ transactionHash: "0x", status: "0x1", logs: real.filter((l) => BigInt(l.blockNumber) === b) }] } as unknown as Source["rpc"];
    expect(await wholeBlocks({ rpc }, [5, 7])).toEqual([real[0]!, real[2]!].map(slim));
    const none = { getBlockReceipts: async () => Promise.reject(new Error("method not found")) } as unknown as Source["rpc"];
    await expect(wholeBlocks({ rpc: none }, [5], { tries: 2, waitMs: 1 })).rejects.toThrow(/not found/);
  });
  it("waits out a spell of pruned history when it lists events, and gives up on any other error at once", async () => {
    const good = mockChain(real, { head: 20n });
    let bad = 4;
    const answer = (message: string) => ({ ...good, getLogs: async (...a: Parameters<typeof good.getLogs>) => (a[0].topics.length || bad-- <= 0 ? good.getLogs(...a) : Promise.reject(new Error(message))) });
    const src = (message: string) => ({ name: "s", window: 10n, concurrency: 1, cache: mkdtempSync(join(tmpdir(), "heimdall-stream-")), rpc: answer(message) }) as unknown as Source;
    const from = Number(CHAIN.aclDeployBlock);
    const guard = mkLog(CHAIN.aclDeployBlock, [TOPIC.UPGRADED]);
    real.push(guard);
    const r = await streamFrom(src("pruned history unavailable"), ACL_STREAM, from, from + 5, { waitMs: 1, retries: 1 });
    expect(r.logs).toEqual([slim(guard)]);
    bad = 99;
    await expect(streamFrom(src("boom"), ACL_STREAM, from, from + 5, { rounds: 2, waitMs: 1, retries: 1 })).rejects.toThrow(/boom/);
    real.pop();
  });
  it("asks for at most 10 tokens at a time", () => {
    const tokens = Array.from({ length: 23 }, (_, i) => `0x${String(i).padStart(40, "0")}` as const);
    expect(tokenStreams(tokens).map((x) => (x.filter.address as Hex[]).length)).toEqual([10, 10, 3]);
  });
});
