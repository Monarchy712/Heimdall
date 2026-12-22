import { describe, expect, it } from "vitest";
import { reduce } from "../core/reducer.js";
import { A, FOREVER, H, World } from "./world.js";

const small = () =>
  new World()
    .transfer("T", "payer", "holder", "a1")
    .tx((w) => w.delegate("holder", "bob", "T", 5_000n))
    .tx((w) => w.delegate("holder", "bob", "T", 0n))
    .tx((w) => w.operator("T", "holder", "op", 900))
    .tx((w) => w.observer("T", "holder", "0", "watcher"))
    .tx((w) => w.observer("T", "holder", "watcher", "0"));

describe("reducer", () => {
  it("rebuilds grants, delegations, operators and observers", () => {
    const s = reduce(small().events);
    expect(s.problems).toEqual([]);
    expect([...s.grants.get(H("a1"))!.keys()]).toEqual([A("payer"), A("holder"), A("T")]);
    expect([...s.delegations.values()][0]).toMatchObject({ delegate: A("bob"), expiry: 0n, counter: 2n });
    expect([...s.operators.values()][0]).toMatchObject({ operator: A("op"), until: 900 });
    expect([...s.observers.values()].flatMap((m) => [...m.values()].flat())).toEqual([expect.objectContaining({ observer: A("watcher"), to: expect.objectContaining({ block: 1_006 }) })]);
  });

  it("gives the state at any block, and does not change its input", () => {
    const w = small();
    const copy = structuredClone(w.events);
    expect([...reduce(w.events, 1_002).delegations.values()][0]!.expiry).toBe(5_000n);
    expect(reduce(w.events, 1_001).delegations.size).toBe(0);
    expect(reduce(w.events, 1_000).events).toBe(0);
    expect(w.events).toEqual(copy);
    expect(reduce(w.events)).toEqual(reduce(copy));
  });

  it("keeps the first grant as the origin when a grant is repeated", () => {
    const s = reduce(new World().tx((w) => w.allow("app", "bob", "x")).tx((w) => w.allow("other", "bob", "x")).events);
    expect(s.grants.get(H("x"))!.get(A("bob"))!.caller).toBe(A("app"));
    expect(s.handlesOf.get(A("bob"))).toEqual([H("x")]);
  });

  it("names an event that is listed twice or out of order", () => {
    const e = small().events;
    const twice = reduce([...e.slice(0, 3), e[2]!, ...e.slice(3)]).problems;
    expect(twice[0]).toMatchObject({ code: "duplicate" });
    expect(twice[0]!.event).toContain("Allowed(");
    const swapped = [...e];
    [swapped[8], swapped[9]] = [swapped[9]!, swapped[8]!];
    expect(reduce(swapped).problems.map((p) => p.code)).toContain("order");
  });

  it("notices a missing or altered delegation from the ACL's own counter", () => {
    const e = small().events;
    const grant = e.findIndex((x) => x.kind === "delegate");
    expect(reduce(e.filter((_, i) => i !== grant)).problems[0]).toMatchObject({ code: "delegation-chain" });
    const altered = e.map((x, i) => (i === grant && x.kind === "delegate" ? { ...x, newExpiry: FOREVER } : x));
    expect(reduce(altered).problems[0]!.event).toContain("RevokedDelegation");
  });
});
