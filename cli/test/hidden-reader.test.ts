import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { verifyWith, type Providers } from "../commands/verify.js";
import { toEvent } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { choose } from "../core/choose.js";
import { reduce } from "../core/reducer.js";
import { CHAIN } from "../lib/chains.js";
import { mockView, timeOf } from "./mockview.js";
import { A, encode, meta, tapeOf, World } from "./world.js";

const NOW = 2_000_000_000;
const up = (n: string) => getAddress(A(n));
const m0 = meta(["T", "app", "evil"], ["T"]);
const map = (w: World, m = m0) => exposure(reduce(w.events), A("holder"), NOW, m);
async function verdict(w: World, m = m0) {
  const truth = w.events.map(encode);
  const LIVE = w.block + 2;
  const inRange = (a: number, b: number) => truth.filter((l) => l[0] >= a && l[0] <= b);
  const p: Providers = {
    states: [{ name: "other", independent: true, view: mockView(truth.map(toEvent), m.contracts) }],
    since: async () => ({ block: LIVE, hash: `0x${LIVE.toString(16).padStart(64, "0")}`, timestamp: timeOf(LIVE), logs: [], meta: m }),
    logs: { name: "other", acl: async (a, b) => ({ logs: inRange(a, b).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }), tokens: async (t, a, b) => ({ logs: inRange(a, b).filter((l) => t.includes(l[4])), calls: 1 }) },
    receipts: [{ name: "other", independent: true, of: async (hs) => truth.filter((l) => hs.includes(l[3])), blocks: async (bs) => truth.filter((l) => bs.includes(l[0])) }],
  };
  return verifyWith(A("holder"), tapeOf(truth, w.block, m), p, { checkpoints: 4, sampleBlocks: 4 });
}

/** The holder once gave `spy` its balance (it is the current one until the last payment). Every call here is one that `spy` can make alone. */
const leftover = () => new World().transfer("T", "payer", "holder", "a1").tx((x) => x.allow("holder", "spy", "holder:a1"));
/** Later: spy lets its contract use the value, the contract opens it to the holder again and emits one look-alike event. */
const asPayment = (w: World) => w.tx((x) => x.allow("spy", "evil", "holder:a1")).tx((x) => x.allow("evil", "holder", "holder:a1").transferEvent("evil", "spy", "holder", "holder:a1"));
const asLimit = (w: World) => w.tx((x) => x.allow("spy", "evil", "holder:a1")).tx((x) => x.allow("evil", "holder", "holder:a1").operator("evil", "holder", "spy", 0, "holder:a1"));

/** P7-F: before, three calls of the reader itself took it off the list. */
describe("an account with lasting access to a balance cannot take itself off the review list", () => {
  it("before: it is in the report", () => {
    const e = map(leftover());
    expect(e.summary.conclusion).toBe("1 account needs review: 1 can read some of your transfers or balances (1 of them a current balance).");
  });
  it.each([["a look-alike payment", asPayment], ["a look-alike operator limit", asLimit]] as const)("after %s it must still need review", (_n, hide) => {
    const e = map(hide(leftover()));
    const spy = e.permanentAccess.find((r) => r.account === up("spy"))!;
        expect(spy.level).toBe("REVIEW");
  });
  it.each([["a look-alike payment", asPayment], ["a look-alike operator limit", asLimit]] as const)("%s about an older balance: verify says PASS and the spy is not in the review list", async (_n, hide) => {
    const w = hide(leftover().transfer("T", "payer", "holder", "a2"));
    const r = await verdict(w);
    const spy = map(w).permanentAccess.find((x) => x.account === up("spy"))!;
    expect(`${r.verdict}, spy ${spy.level}`).toBe("PASS, spy REVIEW");
  });
  it("a token that moves the value it is given, without making a new one: naming the holder's balance as the amount hides the same", () => {
    const w = leftover().tx((x) => x.allow("T", "holder", "holder:a1").transferEvent("T", "spy", "holder", "holder:a1"));
    expect(map(w).permanentAccess.find((r) => r.account === up("spy"))!.level).toBe("REVIEW");
  });
  it.each([["payment", (x: World) => x.transferEvent("evil", "spy", "holder", "total")], ["limit", (x: World) => x.operator("evil", "holder", "spy", 0, "total")]] as const)("the same for a value that an app made (%s)", (_n, event) => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.allow("app", "app", "total").allow("app", "holder", "total")).tx((x) => x.allow("holder", "spy", "total"));
    expect(map(w).permanentAccess.find((r) => r.account === up("spy"))!.level).toBe("REVIEW");
    w.tx((x) => x.allow("spy", "evil", "total")).tx((x) => { x.allow("evil", "holder", "total"); event(x); });
    expect(map(w).permanentAccess.find((r) => r.account === up("spy"))!.level).toBe("REVIEW");
  });
  it("nor in the same block: a value that an app made does not become a payment of a contract that came later", () => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) =>
      x.allow("app", "app", "total").allow("app", "holder", "total").allow("app", "spy", "total").allow("spy", "evil", "total").allow("evil", "holder", "total").transferEvent("evil", "spy", "holder", "total"));
    expect(map(w).permanentAccess.find((r) => r.account === up("spy"))!.level).toBe("REVIEW");
  });
  it("a payer's contract that opens the amount to the holder itself is still the other side", () => {
    const w = new World().tx((x) =>
      x.allow("payer", "holder", "a1").allow("T", "T", "b").allow("T", "holder", "b").allow("T", "payer", "a1").allow("T", "holder", "a1").allow("T", "T", "a1").transferEvent("T", "payer", "holder", "a1"));
    expect(map(w).summary.needReview).toBe(0);
  });
});

const NEVER = 2 ** 48 - 1;
describe("a balance that is named as an operator's limit", () => {
  // OpenZeppelin bc5919b: setOperator(op, until, limit = my own balance handle, proof = ""), then _setOperator allows it to the operator
  const w = () => new World().transfer("T", "payer", "holder", "a1").tx((x) => x.allow("T", "T", "holder:a1").allow("T", "holder", "holder:a1").allow("T", "op", "holder:a1").operator("T", "holder", "op", NEVER, "holder:a1"));
  it("an operator whose limit is the holder's balance is named as a reader of the current balance", () => {
    const e = map(w());
    const op = e.permanentAccess.find((r) => r.account === up("op"))!;
    expect.soft(op.level).toBe("REVIEW");
    expect(op.currentBalanceOf).toEqual(["T"]);
  });
  it("verify: complete history", async () => {
    const r = await verdict(w());
    expect(r.verdict).toBe("PASS");
  });
  it("a payer's contract hides a reader of the holder's first balance by calling it a limit", () => {
    const honest = new World().tx((x) => x.allow("payer", "holder", "b1").allow("payer", "spy", "b1").allow("T", "T", "b1").allow("T", "holder", "b1").allow("T", "payer", "a1").allow("T", "holder", "a1").allow("T", "T", "a1").transferEvent("T", "payer", "holder", "a1"));
    const evil = new World().tx((x) => x.allow("payer", "holder", "b1").allow("payer", "spy", "b1").operator("payer", "holder", "spy", 0, "b1").allow("T", "T", "b1").allow("T", "holder", "b1").allow("T", "payer", "a1").allow("T", "holder", "a1").allow("T", "T", "a1").transferEvent("T", "payer", "holder", "a1"));
    const [a, b] = [map(honest), map(evil)];
    expect.soft(a.permanentAccess.find((r) => r.account === up("spy"))!.currentBalanceOf).toEqual(["T"]);
    expect(b.permanentAccess.find((r) => r.account === up("spy"))!.level).toBe("REVIEW");
  });
});


/** The auditor can read the balances before and after payment a2, for example because it was the observer then. */
const base = () =>
  new World()
    .transfer("T", "payer", "holder", "a1")
    .tx((x) => x.allow("holder", "auditor", "holder:a1"))
    .transfer("T", "payer", "holder", "a2")
    .tx((x) => x.allow("holder", "auditor", "holder:a2"))
    .transfer("T", "payer", "holder", "a3");
const ask = (w: World, from = 1_003) => choose(reduce(w.events), { holder: A("holder"), auditor: A("auditor"), token: A("T"), direction: "in", from, to: w.block }, NOW, meta(["T", "evil"], ["T"]));

describe("an auditor cannot make Heimdall forget that it can read two balances", () => {
  it("before: the total of a2 and a3 is refused, because the auditor can subtract a2", () => {
    expect(ask(base()).problem?.code).toBe("known");
  });
  it.each([["payment", (x: World) => x.transferEvent("evil", "auditor", "holder", "holder:a1")], ["limit", (x: World) => x.operator("evil", "holder", "auditor", 0, "holder:a1")]] as const)("after three calls of the auditor (look-alike %s) it must still be refused", (_n, event) => {
    const w = base().tx((x) => x.allow("auditor", "evil", "holder:a1")).tx((x) => { x.allow("evil", "holder", "holder:a1"); event(x); });
    const c = ask(w);
    expect(c.payments.map((p) => p.amount).length).toBe(2);
    expect(c.problem?.code).toBe("known");
  });
  it("a payment that a second contract also claims still counts as known, if the auditor can read it", () => {
    const w = new World()
      .tx((x) => x.allow("evil", "holder", "a1").transferEvent("evil", "payer", "holder", "a1").allow("T", "T", "b1").allow("T", "holder", "b1").allow("T", "payer", "a1").allow("T", "holder", "a1").allow("T", "T", "a1").transferEvent("T", "payer", "holder", "a1"))
      .transfer("T", "payer", "holder", "a2")
      .transfer("T", "payer", "holder", "a3")
      .tx((x) => x.delegate("payer", "auditor", "*", 2_100_000_000n));
    expect(ask(w, 1_000).problem?.code).toBe("known");
  });
});
