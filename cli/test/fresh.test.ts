import { encodeAbiParameters, toEventSelector } from "viem";
import { describe, expect, it } from "vitest";
import { exposure } from "../core/exposure.js";
import { lateValues, madeIn, mayBeOlder } from "../core/fresh.js";
import { reduce } from "../core/reducer.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import { A, H, meta, World } from "./world.js";

const NOW = 2_000_000_000;
const word = (a: string): Hex => `0x${a.slice(2).padStart(64, "0")}`;
/** What the executor emits for an addition: two operands, a flag, and the new value. */
const add = (lhs: string, rhs: string, result: string, address: string = CHAIN.executor) => ({ address: address as Hex, topics: [toEventSelector("FheAdd(address,bytes32,bytes32,bytes1,bytes32)"), word(A("T"))], data: encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes1" }, { type: "bytes32" }], [H(lhs), H(rhs), "0x00", H(result)]) });
const input = (result: string) => ({ address: CHAIN.executor as Hex, topics: [toEventSelector("VerifyInput(address,bytes32,address,bytes,uint8,bytes32)"), word(A("T"))], data: encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "bytes" }, { type: "uint8" }, { type: "bytes32" }], [H(result), A("holder"), "0x12", 5, H(result)]) });

/** The snapshot ends after `n` events; the page has the holder's part of it and everything that came later. */
const page = (w: World, cut: number, receipts: Record<string, Parameters<typeof madeIn>[0]> = {}) => {
  const mine = (h: Hex) => w.events.some((e) => e.block <= cut && e.kind === "allow" && e.account === A("holder") && e.handle === h);
  const saved = w.events.filter((e) => e.block <= cut && (e.kind !== "allow" || mine(e.handle)));
  const fresh = w.events.filter((e) => e.block > cut);
  const late = lateValues(reduce(saved), fresh, A("holder"));
  const made = new Map(Object.entries(receipts).map(([tx, logs]) => [tx as Hex, madeIn(logs)]));
  const unsure = mayBeOlder(late, made);
  return { late, unsure, map: exposure(reduce([...saved, ...fresh]), A("holder"), NOW, meta(["T", "app"]), unsure) };
};
const old = () => new World().tx((w) => w.allow("app", "app", "v").allow("app", "stranger", "v"));

describe("values that reach the holder after the snapshot (P5-A2)", () => {
  it("one that somebody else could read before is never called unknown history or 'only you'", () => {
    const w = old();
    const cut = w.block;
    const p = page(w.tx((x) => x.allow("app", "holder", "v")), cut);
    expect(p.late.map((l) => l.handle)).toEqual([H("v")]);
    expect([...p.unsure]).toEqual([H("v")]);
    expect(p.map.summary.mayBeOlder).toBe(1);
    expect(p.map.summary.conclusion).toBe("No transfer or balance on this chain is known to be yours. 1 value reached you after the saved history ends and may be older than that. Whoever could read it before appears after the next refresh.");
    // The whole history knows better, and the page must not contradict it.
    expect(exposure(reduce(w.events), A("holder"), NOW, meta(["T", "app"])).summary).toMatchObject({ mayBeOlder: 0, sharedValues: { values: 1 } });
  });

  it("one that the executor made in the same transaction is new: nobody could read it before", () => {
    const w = new World().transfer("T", "payer", "holder", "a0");
    const cut = w.block;
    w.transfer("T", "payer", "holder", "a1");
    const tx = w.events.at(-1)!.hash;
    const p = page(w, cut, { [tx]: [add("x", "y", "a1"), add("holder:a0", "a1", "holder:a1")] });
    expect(p.unsure.size).toBe(0);
    expect(p.map.summary.conclusion).toMatch(/^Nothing needs review: only you,/);
    const unread = page(w, cut);
    expect(unread.unsure.size).toBe(2);
    expect(unread.map.summary.conclusion).not.toMatch(/only you/);
    expect(unread.map.summary.conclusion).toMatch(/2 values reached you after the saved history ends/);
    // The payment is the holder's all the same, and nothing known is left out.
    expect(unread.map.tokens[0]).toMatchObject({ amounts: 2 });
  });

  it.each([
    ["it was only an operand", [add("v", "x", "other")]],
    ["it came from a user's input, which can be sent twice", [input("v")]],
    ["another contract claims to have made it", [add("x", "y", "v", A("fake"))]],
    ["the receipt could not be read", undefined],
  ])("is not proven new if %s", (_why, logs) => {
    const w = old();
    const cut = w.block;
    w.tx((x) => x.allow("app", "holder", "v"));
    expect(page(w, cut, logs ? { [w.events.at(-1)!.hash]: logs } : {}).unsure.size).toBe(1);
  });

  it("keeps what is known about such a value: the warning never hides a reader", () => {
    const w = new World().transfer("T", "payer", "holder", "a0");
    const cut = w.block;
    w.tx((x) => x.allow("app", "app", "v").allow("app", "holder", "v").allow("app", "spy", "v"));
    const p = page(w, cut);
    expect(p.unsure.size).toBe(1);
    expect(p.map.summary).toMatchObject({ needReview: 1, canReadOnlyAppValues: 1, mayBeOlder: 1 });
    expect(p.map.summary.conclusion).toMatch(/^1 account needs review.*may be older than that/);
  });

  it("looks at the first new event about a value, not at the one that gave it to the holder", () => {
    const w = new World().transfer("T", "payer", "holder", "a0");
    const cut = w.block;
    w.tx((x) => x.allow("app", "app", "v"));
    const madeAt = w.events.at(-1)!.hash;
    w.tx((x) => x.allow("app", "holder", "v"));
    const p = page(w, cut, { [madeAt]: [add("x", "y", "v")] });
    expect(p.late).toEqual([{ handle: H("v"), tx: madeAt }]);
    expect(p.unsure.size).toBe(0);
  });
});
