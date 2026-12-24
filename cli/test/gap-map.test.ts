import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import type { Ev } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { givenBy, reduce } from "../core/reducer.js";
import { CHAIN } from "../lib/chains.js";
import { A, FOREVER, H, meta, World } from "./world.js";

const NEVER = 2 ** 48 - 1;
const up = (x: string) => getAddress(A(x));
const map = (w: World, who = "holder", contracts = ["T", "app"]) => exposure(reduce(w.events), A(who), 1_500_000_000, meta(contracts));
const why = (w: World, who: string) => map(w).permanentAccess.find((r) => r.account === up(who))!.reasons.map((r) => r.code);
const paid = (extra?: (w: World) => void) => new World().transfer("T", "payer", "holder", "a1", extra);
const deny = (w: World, account: string, denied: boolean) => w.tx((x) => void x.events.push({ block: x.block, tx: 0, log: 0, hash: H(`${x.block}`), kind: "deny", account: A(account), denied } as Ev));

describe("the state from the events", () => {
  it("a delegation that was ended ends there, also when it is given again later", () => {
    const w = new World().tx((x) => x.delegate("holder", "bob", "T", FOREVER)).tx((x) => x.delegate("holder", "bob", "T", 0n)).tx((x) => x.delegate("holder", "bob", "T", FOREVER));
    expect(reduce(w.events).delegationPeriods.get(A("bob"))!.map((p) => [p.from.block, p.to?.block ?? null])).toEqual([[1_001, 1_002], [1_003, null]]);
  });
  it("knows which accounts the access list blocks", () => {
    const w = deny(deny(paid(), "payer", true), "shop", true);
    expect([...reduce(w.events).denied].sort()).toEqual([A("payer"), A("shop")].sort());
    expect([...reduce(deny(w, "payer", false).events).denied]).toEqual([A("shop")]);
  });
  it("access that somebody else gives again keeps its first time, and a balance stays a balance", () => {
    const w = new World()
      .tx((x) => x.allow("app", "holder", "bal").allow("T", "T", "bal").allow("T", "holder", "bal").allow("T", "holder", "a1").allow("T", "T", "a1").transferEvent("T", "app", "holder", "a1"))
      .tx((x) => x.allow("T", "holder", "bal"));
    expect(givenBy(reduce(w.events).grants.get(H("bal"))!.get(A("holder")), A("T"))!.block).toBe(1_001);
    expect(map(w).tokens).toMatchObject([{ amounts: 1, balances: 1 }]);
  });
  it("an operator with a limit that is set again without one has no limit", () => {
    const w = paid().tx((x) => x.operator("T", "holder", "op", NEVER, "limit")).tx((x) => x.operator("T", "holder", "op", NEVER));
    expect(map(w).canMove).toMatchObject([{ account: up("op"), limit: null }]);
  });
  it("an operator that is ended in the transaction that set it is over", () => {
    const w = paid().tx((x) => x.operator("T", "holder", "op", NEVER, "limit").operator("T", "holder", "op", 0));
    expect(map(w).canMove).toEqual([]);
  });
});

describe("why somebody can read", () => {
  it("an operator that was renewed after the payment is still the reason", () => {
    const w = new World().tx((x) => x.operator("T", "holder", "op", NEVER)).transfer("T", "payer", "holder", "a1", (x) => x.allow("T", "op", "a1")).tx((x) => x.operator("T", "holder", "op", NEVER - 1));
    expect(why(w, "op")).toEqual(["operator"]);
  });
  it("a permission that came after the access does not explain it", () => {
    expect(why(paid((x) => x.allow("T", "op", "a1")).tx((x) => x.operator("T", "holder", "op", NEVER)), "op")).toEqual(["token-allowed"]);
    expect(why(paid((x) => x.allow("T", "eye", "a1")).tx((x) => x.observer("T", "holder", "0", "eye")), "eye")).toEqual(["token-allowed"]);
  });
  it("only the observer itself reads as an observer", () => {
    const w = new World().tx((x) => x.observer("T", "holder", "0", "eye")).transfer("T", "payer", "holder", "a1", (x) => x.allow("T", "eye", "a1").allow("T", "stranger", "a1"));
    expect([why(w, "eye"), why(w, "stranger")]).toEqual([["observer"], ["token-allowed"]]);
  });
  it("the operator and the observer of the other side are named as such", () => {
    const w = new World().tx((x) => x.operator("T", "payer", "op", NEVER).observer("T", "payer", "0", "eye")).tx(() => {}).transfer("T", "payer", "holder", "a1", (x) => x.allow("T", "op", "a1").allow("T", "eye", "a1"));
    expect([why(w, "op"), why(w, "eye")]).toEqual([["other-side-operator"], ["other-side-observer"]]);
  });
  it("a new token has no other side whose operator could be the reason", () => {
    expect(why(new World().transfer("T", "0", "holder", "a1", (x) => x.allow("T", "stranger", "a1")), "stranger")).toEqual(["token-allowed"]);
  });
  it("nobody hides what the holder or the token gave by giving it a moment before", () => {
    expect(why(paid().tx((x) => x.allow("payer", "friend", "a1").allow("holder", "friend", "a1")), "friend")).toEqual(["you-allowed"]);
    expect(why(paid((x) => x.allow("payer", "third", "a1").allow("T", "third", "a1")), "third")).toEqual(["token-allowed"]);
  });
  it("a disclosure contract is expected only where the holder let it in", () => {
    const sd = CHAIN.disclosureContracts[0]!;
    const level = (by: string) => map(paid().tx((x) => x.allow(by, sd, "a1"))).permanentAccess.find((r) => r.account === getAddress(sd))!.level;
    expect([level("holder"), level("payer")]).toEqual(["EXPECTED", "REVIEW"]);
  });
  it("a delegation to the holder is not somebody else who can read", () => {
    const e = map(paid().tx((x) => x.delegate("payer", "holder", "*", FOREVER)));
    expect([e.delegatesOfOthers, e.summary.needReview]).toEqual([[], 0]);
  });
  it("a value that another contract got first is not called the own value of a holder that is a contract", () => {
    const w = new World().tx((x) => x.allow("app", "helper", "v").allow("app", "vault", "v"));
    const e = map(w, "vault", ["T", "app", "helper", "vault"]);
    expect(e.summary.sharedValues.values).toBe(1);
    expect(e.apps).toMatchObject([{ yours: 0, shared: 1 }]);
    const first = new World().tx((x) => x.allow("app", "vault", "v").allow("app", "helper", "v"));
    expect(map(first, "vault", ["T", "app", "helper", "vault"]).apps).toMatchObject([{ yours: 1, shared: 0 }]);
  });
});
