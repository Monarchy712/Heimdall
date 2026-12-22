import { decodeFunctionResult, encodeAbiParameters, getAddress, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { confirmEnded, knownChange, lookNow, viewOf, yes as isYes } from "../core/ask.js";
import { refuseReserved } from "../lib/live.js";
import { exposure } from "../core/exposure.js";
import { fixPlan, KEEP_EXPOSED, refuseFix } from "../core/fix.js";
import { reduce } from "../core/reducer.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { encodeView } from "../lib/multicall.js";
import type { RawLog, Rpc } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import { A, FOREVER, meta, World } from "./world.js";

const NEVER = 2 ** 48 - 1;
const w = new World()
  .tx((x) => x.observer("T", "holder", "0", "watcher"))
  .transfer("T", "payer", "holder", "a1")
  .transfer("L", "payer", "holder", "l1")
  .tx((x) => x.delegate("holder", "bob", "*", FOREVER))
  .tx((x) => x.operator("T", "holder", "op", NEVER))
  .tx((x) => x.operator("L", "holder", "bot", NEVER, "limit"));
const state = reduce(w.events);
const findings = fixPlan(exposure(state, A("holder"), 2_000_000_000, meta(["T", "L"], ["T", "L"]))).findings;
const finding = (who: string) => findings.find((f) => f.account === getAddress(A(who)) && f.call)!;
/** the real ABI decoder, then the rule */
const q = (who: string) => {
  const [ask] = finding(who).ask;
  const view = viewOf(ask!);
  return { ask: ask!, to: view.to, data: encodeView(view), active: (answer: Hex, now: bigint) => isYes(ask!, decodeFunctionResult({ abi: view.abi, functionName: view.functionName, data: answer } as never), Number(now)) };
};
/** what Multicall3 returns for one question */
const wrapped = (answer: Hex, success = true) => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[[success, answer]]] as never);
const uint = (x: bigint) => encodeAbiParameters([{ type: "uint64" }], [x]);
const bool = (x: boolean) => encodeAbiParameters([{ type: "bool" }], [x]);
const pair = (x: boolean) => encodeAbiParameters([{ type: "bool" }, { type: "bytes32" }], [x, `0x${"f".repeat(64)}`]);
const addr = (x: string) => encodeAbiParameters([{ type: "address" }], [x as Hex]);

describe("the question behind each fix (C5)", () => {
  it.each([
    ["a delegation", "bob", uint(FOREVER), uint(0n)],
    ["an operator", "op", bool(true), bool(false)],
    ["an operator with a limit", "bot", pair(true), pair(false)],
    ["an observer", "watcher", addr(A("watcher")), addr(A("0"))],
  ])("%s", (_what, who, yes, no) => {
    expect(q(who).active(yes, 1_000n)).toBe(true);
    expect(q(who).active(no, 1_000n)).toBe(false);
  });
  it("a delegation is over in the second it expires", () => {
    expect(q("bob").active(uint(1_000n), 999n)).toBe(true);
    expect(q("bob").active(uint(1_000n), 1_000n)).toBe(false);
  });
  it("asks the ACL about the holder, the delegate and the contract of the delegation", () => {
    expect(q("bob").to).toBe(CHAIN.acl);
    for (const a of [A("holder"), A("bob"), A("*")]) expect(q("bob").data).toContain(a.slice(2));
  });
});

describe("who may confirm a fix (C5)", () => {
  const asked: string[] = [];
  const source = (name: string, answer: Hex | Error, head = 200n): Source =>
    ({ name, rpc: { blockNumber: async () => head, getBlockHeader: async () => ({ timestamp: 5_000n }), call: async () => { asked.push(name); if (answer instanceof Error) throw answer; return wrapped(answer, answer !== "0x"); } } }) as unknown as Source;
  const ask = (...s: Source[]) => ((asked.length = 0), confirmEnded(q("bob").ask, s, ["builder"], 150, 50));

  it("never asks the provider that built the history", async () => {
    expect(await ask(source("builder", uint(0n)), source("other", uint(0n)))).toMatchObject({ by: "other", block: 200, ended: true });
    expect(asked).toEqual(["other"]);
  });
  it("does not take silence for an answer", async () => {
    const r = await ask(source("builder", uint(0n)), source("other", new Error("rate limit")));
    expect(r).toMatchObject({ by: null, ended: null, failed: [{ source: "other", error: "rate limit" }] });
  });
  it("does not take a contract that fails for an answer", async () => {
    expect(await ask(source("other", "0x"))).toMatchObject({ by: null, ended: null, failed: [{ source: "other", error: "the contract did not answer" }] });
  });
  it("passes on a provider that says the permission is still there", async () => {
    expect(await ask(source("other", uint(FOREVER)), source("third", uint(0n)))).toMatchObject({ by: "other", ended: false });
  });
  it("skips a provider that has not reached the block of the fix", async () => {
    expect(await ask(source("slow", uint(FOREVER), 149n), source("third", uint(0n)))).toMatchObject({ by: "third", ended: true, failed: [{ source: "slow", error: "it is only at block 149" }] });
  });
});

describe("what is read right before a fix is sent (P5-D2)", () => {
  const me = A("holder");
  const rpc = (o: { active?: bigint; waiting?: number; later?: number[] } = {}) => {
    const asked: [bigint, bigint][] = [];
    const r = {
      blockNumber: async () => 2_000n,
      getBlockHeader: async () => ({ timestamp: 5_000n }),
      nonce: async (_a: Hex, tag: string) => 7 + (tag === "pending" ? (o.waiting ?? 0) : 0),
      call: async () => wrapped(uint(o.active ?? FOREVER)),
      getLogs: async (f: { topics: unknown[] }, from: bigint, to: bigint) => {
        expect(f.topics[0]).toEqual([TOPIC.DELEGATED, TOPIC.REVOKED]);
        asked.push([from, to]);
        return (o.later ?? []).map((b) => ({ blockNumber: `0x${b.toString(16)}` }) as RawLog);
      },
    } as unknown as Rpc;
    return { r, asked };
  };
  const known = knownChange(state, me, finding("bob"));
  const look = async (o?: Parameters<typeof rpc>[0], chainId = 97, signer = me) => refuseFix(finding("bob"), me, await lookNow(rpc(o).r, finding("bob"), signer, chainId, { known, upTo: 1_500 }));

  it("lets a good fix through, and looks for changes only after the history", async () => {
    expect(known).toBeGreaterThan(1_000);
    expect(await look()).toBeNull();
    const { r, asked } = rpc();
    await lookNow(r, finding("bob"), me, 97, { known, upTo: 1_500 });
    expect(asked).toEqual([[1_501n, 2_000n]]);
  });
  it.each([
    ["another chain", {}, 56, me, /chain 56/],
    ["another wallet", {}, 97, A("bob"), /only the holder/],
    ["a permission that is over", { active: 0n }, 97, me, /already over/],
    ["a transaction that waits", { waiting: 1 }, 97, me, /still waiting/],
    ["a change in the same block", { later: [2_000] }, 97, me, /one change per block/],
  ] as const)("refuses with %s", async (_what, o, chainId, signer, why) => {
    expect(await look(o as never, chainId, signer)).toMatch(why);
  });
});

it("every finding names its transaction and the question that the chain can answer", () => {
  for (const f of findings) {
    expect(f.proof.length).toBeGreaterThan(0);
    expect(f.ask.length).toBeGreaterThan(0);
    for (const p of f.proof) expect(w.events.some((e) => e.hash === p.tx && e.block === p.block)).toBe(true);
    if (f.call) expect(f.ask).toHaveLength(1);
  }
});

it("nothing can be sent from a treasury that is kept for the video or for the owner's own test (P6-S1)", () => {
  expect(() => refuseReserved("0x9F0620fEd21e57060FA2C3a7a41E5D8bBb6153B0")).toThrow(/RECORDING_2 is kept for the video/);
  expect(() => refuseReserved("0x967b16e95e3426A8cAC01555Ef06DA8090e99777".toLowerCase())).toThrow(/RECORDING_5 is kept for the owner's MetaMask test/);
});

it("nothing can be sent from SHOWCASE, whatever asks for it (C4)", () => {
  expect(() => refuseReserved(getAddress(KEEP_EXPOSED[0]!))).toThrow(/SHOWCASE stays as it is/);
  expect(() => refuseReserved(A("holder"))).not.toThrow();
});
