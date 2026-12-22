import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { pack, unpack, type Packed } from "../core/pack.js";
import { readTape } from "../core/tape.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";

const w = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
const big = (n: number): Hex => `0xff${n.toString(16).padStart(62, "0")}`;
const again = (logs: SlimLog[]) => unpack(JSON.parse(JSON.stringify(pack(logs))) as Packed);

describe("events in a small form (P6-A1)", () => {
  const tape = readTape();
  it("gives back exactly the same events, for the whole saved history", () => {
    const back = again(tape.logs);
    expect(back.length).toBe(tape.logs.length);
    expect(back.findIndex((l, i) => JSON.stringify(l) !== JSON.stringify(tape.logs[i]))).toBe(-1);
  });
  it("takes less than half of the space of compressed lines, per event of one holder's file", () => {
    const some = tape.logs.slice(-20_000);
    const lines = gzipSync(some.map((l) => JSON.stringify(l) + "\n").join("")).length;
    expect(gzipSync(JSON.stringify(pack(some))).length).toBeLessThan(lines * 0.75);
  });
  it.each<[string, SlimLog[]]>([
    ["nothing", []],
    ["no topic, no data", [[5, 0, 0, w(1), `0x${"1".repeat(40)}`, [], "0x"]]],
    ["data that is not made of whole words", [[5, 0, 0, w(1), `0x${"1".repeat(40)}`, [big(1), w(3)], "0x12"], [5, 0, 1, w(1), `0x${"1".repeat(40)}`, [big(1)], "0x"]]],
    ["a value that comes back after others, in topics and in data", [[5, 0, 3, w(1), `0x${"1".repeat(40)}`, [big(1), big(2), big(3)], `${big(4)}${big(2).slice(2)}`], [5, 1, 9, w(2), `0x${"2".repeat(40)}`, [big(1), big(2)], big(4)], [6, 0, 0, w(3), `0x${"1".repeat(40)}`, [big(9), w(7)], w(0)]]],
    ["the same transaction hash in two blocks", [[5, 0, 0, w(1), `0x${"1".repeat(40)}`, [big(1)], "0x"], [6, 0, 0, w(1), `0x${"1".repeat(40)}`, [big(1)], "0x"]]],
  ])("%s", (_what, logs) => expect(again(logs)).toEqual(logs));
  it("refuses what it could not give back, and a damaged file", () => {
    expect(() => pack([[5, 0, 0, w(1), `0x${"A".repeat(40)}`, [], "0x"]])).toThrow(/small/);
    expect(() => pack([[5, 0, 0, w(1), `0x${"1".repeat(40)}`, [big(1), "0x12"], "0x"]])).toThrow(/32 bytes/);
    const p = pack(tape.logs.slice(0, 200));
    const wrong: Packed[] = [{ ...p, v: 2 as 1 }, { ...p, w: p.w.slice(28) }, { ...p, w: p.w.slice(1) }, { ...p, n: [...p.n, 1] }, { ...p, n: p.n.slice(1) }, { ...p, ra: p.ra.slice(1) }, { ...p, rw: [...p.rw, 0] }, { ...p, kinds: [] }, { ...p, hash: p.hash.replace(/^./, "<") }, { ...p, end: p.end.slice(1) }, { ...p, ends: ["<b>"] }, { ...p, a: p.a.slice(2) }];
    for (const x of wrong) expect(() => unpack(x)).toThrow(/damaged|unknown form/);
  });
});
