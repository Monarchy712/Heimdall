import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { allowAll, discloseCall, type Call, type Scope } from "../core/calls.js";
import { low } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { accountOfAsk, fixPlan, idOfAsk } from "../core/fix.js";
import { reduce } from "../core/reducer.js";
import type { Pending } from "../core/send.js";
import { DISCLOSE_WITH, resumeTotal } from "../core/total.js";
import type { Rpc } from "../lib/rpc.js";
import { hashOf } from "./mocksite.js";
import { A, FOREVER, H, meta, World } from "./world.js";

const NEVER = 2 ** 48 - 1;
const scope: Scope = { auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_003, label: "Q4" };
const amounts = [H("p1"), H("p2")];
/** A transaction that is in a block, and whose receipt holds no event at all. */
const resume = (call: Call) => {
  const rpc = {
    follow: async () => ({ seen: true, nonce: 1, receipt: { ok: true, block: 1_010, from: A("holder"), to: call.to, logs: [] } }),
    getBlockHeader: async (n: bigint) => ({ number: n, hash: hashOf(Number(n)), timestamp: 1_800_000_000n }),
  } as unknown as Rpc;
  const p: Pending = { holder: A("holder"), tx: H("tx"), nonce: 1, at: 0, call, finding: null, ask: null, total: scope, since: 1_000 };
  return resumeTotal(p, { read: [{ name: "a", rpc }], confirm: [], keep: () => {}, now: () => 5_000, sleep: async () => {} }, () => {});
};

describe("after a reload", () => {
  it("the first confirmation of a total is only the first, and discloses nothing", async () => {
    expect(await resume(allowAll(amounts, DISCLOSE_WITH))).toMatchObject({ part: 1, step: { step: "in a block" } });
  });
  it("the second one is never called done if its transaction holds no total", async () => {
    expect(await resume(discloseCall(DISCLOSE_WITH, scope, amounts))).toMatchObject({ part: 2, step: { step: "unclear" } });
  });
  it("a waiting fix belongs to the finding whose number and account it had", () => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", NEVER)).tx((x) => x.delegate("holder", "bob", "*", FOREVER)).tx((x) => x.observer("T", "holder", "0", "eye"));
    const mine = fixPlan(exposure(reduce(w.events), A("holder"), 1_500_000_000, meta(["T"]))).findings.filter((f) => f.call);
    expect(mine.map((f) => low(f.account)).sort()).toEqual([A("op"), A("bob"), A("eye")].sort());
    for (const f of mine) expect([idOfAsk(getAddress(A("holder")), f.ask[0]!), accountOfAsk(f.ask[0]!)]).toEqual([f.id, f.account]);
    expect(idOfAsk(getAddress(A("shop")), mine[0]!.ask[0]!)).toBeNull();
  });
});
