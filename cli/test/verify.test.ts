import { describe as group, expect, it } from "vitest";
import { describe, type Ev } from "../core/events.js";
import { pickCheckpoints, strangers, verifyStates } from "../core/verify.js";
import { mockView, timeOf } from "./mockview.js";
import { A, FOREVER, meta, World } from "./world.js";

const world = () =>
  new World()
    .transfer("T", "payer", "holder", "a1")
    .transfer("T", "holder", "shop", "a2")
    .tx((w) => w.allow("holder", "shop", "a1"))
    .tx((w) => w.allow("holder", "auditor", "a1"))
    .tx((w) => w.delegate("holder", "bob", "T", FOREVER))
    .tx((w) => w.operator("T", "holder", "op", 2 ** 48 - 1))
    .tx((w) => w.operator("T", "holder", "op", 0))
    .tx((w) => w.operator("T", "holder", "brief", timeOf(1_009)))
    .tx((w) => w.observer("T", "holder", "0", "watcher"))
    .transfer("T", "payer", "holder", "a3", (w) => w.open("T", "a3"));

const m = meta(["T"]);
const truth = world().events;
const pinned = world().block + 3;
const run = (tape: Ev[]) => verifyStates(tape, A("holder"), m, 1_001, pinned, [{ name: "other", independent: true, view: mockView(truth, m.contracts) }], { everyAccount: true });
const at = (f: (e: Ev) => boolean) => {
  const i = truth.findIndex(f);
  if (i < 0) throw new Error("no such event in the test world");
  return i;
};
const without = (i: number) => truth.filter((_, k) => k !== i);
const isGrant = (who: string) => (e: Ev) => e.kind === "allow" && e.caller === A("holder") && e.account === A(who);

group("verify: rebuilt state against the chain", () => {
  it("finds nothing wrong with the true history, and asks about pairs that were never granted", async () => {
    const r = await run(truth);
    expect(r.problems).toEqual([]);
    expect(r.mismatches).toEqual([]);
    expect(r.checkpoints.length).toBeGreaterThanOrEqual(10);
    expect(r.checkpoints[0]!.block).toBe(1_000);
    expect(r.checkpoints.every((c) => c.neverGranted > 0)).toBe(true);
  });

  it("fails when a grant to a known account is dropped, and says which one to look up", async () => {
    const i = at(isGrant("shop"));
    const r = await run(without(i));
    const e = truth[i]!;
    expect(r.mismatches[0]).toMatchObject({ check: "access", rebuilt: "not allowed", chain: "allowed", find: { handle: e.kind === "allow" && e.handle, account: A("shop") } });
  });

  it("cannot see a dropped grant whose account appears nowhere else: only the second event list catches that", async () => {
    expect((await run(without(at(isGrant("auditor"))))).mismatches).toEqual([]);
  });

  it("fails and names the event when a grant is altered or invented", async () => {
    const i = at(isGrant("shop"));
    const altered = { ...truth[i]!, account: A("op") } as Ev;
    const r = await run(truth.map((e, k) => (k === i ? altered : e)));
    expect(r.mismatches.map((x) => x.event)).toContain(describe(altered));
    const last = truth.at(-1)!;
    const invented = { ...truth[i]!, block: last.block, log: last.log + 1, account: A("op") } as Ev;
    expect((await run([...truth, invented])).mismatches[0]).toMatchObject({ check: "access", rebuilt: "allowed", chain: "not allowed", event: describe(invented) });
  });

  it("fails when the end of an operator approval is dropped", async () => {
    const r = await run(without(at((e) => e.kind === "operator" && e.until === 0)));
    expect(r.mismatches[0]).toMatchObject({ check: "operator", rebuilt: "active", chain: "not active" });
  });

  it("fails when a delegation, an observer or a public value is altered", async () => {
    const change = (kind: Ev["kind"], patch: object) => run(truth.map((e) => (e.kind === kind ? ({ ...e, ...patch } as Ev) : e)));
    expect((await change("delegate", { newExpiry: 5n })).mismatches.map((x) => x.check)).toContain("delegation");
    expect((await change("observer", { current: A("bob") })).mismatches.map((x) => x.check)).toContain("observer");
    expect((await run(without(at((e) => e.kind === "public")))).mismatches.map((x) => x.check)).toContain("public");
  });

  it("fails when a whole transfer is missing, because the balance is out of date", async () => {
    const last = truth.at(-1)!.block;
    expect((await run(truth.filter((e) => e.block !== last))).mismatches.map((x) => x.check)).toContain("balance");
  });

  it("picks at least the asked number of blocks, starting before the first event", () => {
    const c = pickCheckpoints([500, 510], 100, 9_000, 12);
    expect(c).toHaveLength(12);
    expect(c[0]).toBe(499);
    expect(c.at(-1)).toBe(9_000);
    expect(new Set(strangers(10)).size).toBe(10);
  });
});
