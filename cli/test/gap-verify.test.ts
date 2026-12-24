import { describe, expect, it } from "vitest";
import type { Ev } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { scope, strangers, verifyStates, type ChainView } from "../core/verify.js";
import type { Hex } from "../lib/rpc.js";
import { mockView } from "./mockview.js";
import { A, FOREVER, meta, World } from "./world.js";

const m = meta(["T", "U"], ["T", "U"]);
const world = () => new World().transfer("T", "payer", "holder", "a1").transfer("T", "holder", "shop", "a2").tx((w) => w.allow("holder", "friend", "a1"));
const run = (events: Ev[], change: Partial<ChainView> = {}) => verifyStates(events, A("holder"), m, 1_001, 1_010, [{ name: "other", independent: true, view: { ...mockView(events, m.contracts), ...change } }], { everyAccount: true });

describe("verify against the chain", () => {
  it("a delegation for every contract, and one for a contract that cannot read the value, agree with the chain", async () => {
    const w = world().tx((x) => x.delegate("holder", "eve", "*", FOREVER)).tx((x) => x.delegate("holder", "bob", "U", FOREVER)).tx((x) => x.delegate("holder", "ann", "T", FOREVER));
    expect((await run(w.events)).mismatches).toEqual([]);
    const lie = await run(w.events, { handleDelegated: async (_b, q) => q.map(() => false) });
    expect(lie.mismatches.some((x) => x.check === "delegated-handle" && x.subject.startsWith(A("eve")))).toBe(true);
  });
  it("compares who is blocked, and fails if the chain says something else", async () => {
    const w = world().tx((x) => void x.events.push({ block: x.block, tx: 0, log: 0, hash: `0x${"1".repeat(64)}` as Hex, kind: "deny", account: A("shop"), denied: true }));
    expect((await run(w.events, { denied: async (_b, a) => a.map((x) => x === A("shop")) })).mismatches).toEqual([]);
    expect((await run(w.events)).mismatches).toMatchObject([{ check: "denied", subject: `account ${A("shop")}`, rebuilt: "true", chain: "false" }]);
  });
  it("fails if the chain says that an account which is called a wallet has code", async () => {
    const r = await run(world().events, { isContract: async (_b, a) => a.map((x) => m.contracts.includes(x) || x === A("shop")) });
    expect(r.mismatches).toMatchObject([{ check: "contract", subject: `account ${A("shop")}`, rebuilt: "wallet", chain: "contract" }]);
  });
  it("asks at every checkpoint about ten accounts that no event names, and counts pairs that were never granted as they are", async () => {
    const { events } = world();
    const asked: number[] = [];
    const real = mockView(events, m.contracts);
    const r = await run(events, { matrix: (b, h, a) => (asked.push(a.filter((x) => strangers(10).includes(x)).length), real.matrix(b, h, a)) });
    expect(asked).toEqual(r.checkpoints.map(() => 10));
    const last = r.checkpoints.at(-1)!;
    expect(last.neverGranted).toBe(last.pairs - r.pairs.granted);
  });
  it("asks about delegations and operators that never existed", async () => {
    const { events } = world();
    const real = mockView(events, m.contracts);
    const [never] = [strangers(1)[0]!];
    const [delegations, operators]: string[][] = [[], []];
    await run(events, {
      delegationExpiry: (b, q) => (delegations!.push(...q.map((k) => `${k.delegator}|${k.delegate}|${k.contract}`)), real.delegationExpiry(b, q)),
      operator: (b, q) => (operators!.push(...q.map((k) => `${k.token}|${k.holder}|${k.operator}`)), real.operator(b, q)),
    });
    for (const c of [A("*"), A("T")]) expect(delegations).toContain(`${A("holder")}|${never}|${c}`);
    expect(delegations).toContain(`${A("T")}|${never}|${A("*")}`);
    expect(operators).toContain(`${A("T")}|${A("holder")}|${never}`);
  });
  it("asks about whoever gave the access as well", () => {
    const w = world().tx((x) => x.allow("app", "holder", "v"));
    expect(scope(reduce(w.events), A("holder")).accounts).toContain(A("app"));
  });
});
