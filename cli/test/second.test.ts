import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareReceipts, operatorStreams, receipts } from "../commands/second.js";
import { slim } from "../lib/windows.js";
import type { Hex } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import { mkLog } from "./mockchain.js";

const real = [mkLog(5n), mkLog(6n), mkLog(7n)];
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
    const r = await compareReceipts(source(0), real.slice(1).map(slim), hashes);
    expect(r.mismatches).toEqual([expect.objectContaining({ rebuilt: "missing", block: 5 })]);
  });
  it("asks for at most 10 tokens at a time", () => {
    const tokens = Array.from({ length: 23 }, (_, i) => `0x${String(i).padStart(40, "0")}` as const);
    expect(operatorStreams(`0x${"1".repeat(40)}`, tokens).map((x) => (x.filter.address as Hex[]).length)).toEqual([10, 10, 3]);
  });
});
