import { describe as group, expect, it } from "vitest";
import { tamper } from "../commands/tamper.js";
import { verifyWith, type Providers } from "../commands/verify.js";
import { describe, toEvent, type Ev } from "../core/events.js";
import type { StateSource } from "../core/verify.js";
import { CHAIN } from "../lib/chains.js";
import type { SlimLog } from "../lib/windows.js";
import { mockView, timeOf } from "./mockview.js";
import { A, encode, FOREVER, meta, tapeOf, World } from "./world.js";

const world = new World()
  .transfer("T", "payer", "holder", "a1")
  .transfer("T", "holder", "shop", "a2")
  .tx((w) => w.allow("holder", "auditor", "a1"))
  .tx((w) => w.delegate("holder", "bob", "T", FOREVER))
  .tx((w) => w.delegate("holder", "eve", "*", FOREVER))
  .tx((w) => w.delegate("holder", "eve", "*", 0n))
  .tx((w) => w.operator("T", "holder", "op", 2 ** 48 - 1))
  .tx((w) => w.operator("T", "holder", "capped", 2 ** 48 - 1, "cap"))
  .tx((w) => w.observer("T", "holder", "0", "watcher"))
  .transfer("T", "holder", "0", "a3", (w) => w.open("T", "a3"))
  // after the tape was saved
  .tx((w) => w.operator("T", "holder", "op", 0))
  .transfer("T", "payer", "holder", "a4");
const PINNED = 1_010;
const LIVE = world.block + 2;
const m = meta(["T"]);
const truth = world.events.map(encode);
const evs = truth.map(toEvent);
const independent: StateSource = { name: "other", independent: true, view: mockView(evs, m.contracts) };
const builder: StateSource = { ...independent, name: "builder", independent: false };
const inRange = (from: number, to: number) => truth.filter((l) => l[0] >= from && l[0] <= to);

/** Providers that always tell the truth. The builder's list of new events can be tampered with. */
const providers = (o: Partial<Providers> & { newEvents?: SlimLog[] } = {}): Providers => ({
  states: [independent, builder],
  since: async () => ({ block: LIVE, hash: `0x${LIVE.toString(16).padStart(64, "0")}`, timestamp: timeOf(LIVE), logs: o.newEvents ?? inRange(PINNED + 1, LIVE), meta: m }),
  logs: {
    name: "other",
    acl: async (from, to) => ({ logs: inRange(from, to).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }),
    tokens: async (tokens, from, to) => ({ logs: inRange(from, to).filter((l) => tokens.includes(l[4])), calls: 1 }),
  },
  receipts: [{ name: "other", independent: true, of: async (hashes) => truth.filter((l) => hashes.includes(l[3])), blocks: async (bs) => truth.filter((l) => bs.includes(l[0])) }],
  ...o,
});
const tape = (logs = truth) => tapeOf(logs, PINNED, m);
const run = (t = tape(), p = providers(), n = 10) => verifyWith(A("holder"), t, p, { checkpoints: n, sampleBlocks: 4 });

group("verdict: independence (A2)", () => {
  it("passes on the true history, extended to a block after the tape", async () => {
    const r = await run();
    expect(r.mismatches).toEqual([]);
    expect(r.verdict).toBe("PASS");
    expect(r.live).toMatchObject({ block: LIVE, newEvents: inRange(PINNED + 1, LIVE).length });
    expect(r.states.checkpoints.at(-1)).toMatchObject({ block: LIVE, independent: true });
    expect(r.states.checkpoints.map((c) => c.block)).toContain(PINNED);
    expect(r.conclusion).toContain(`all ${r.states.checkpoints.length} answered by a provider that did not build the tape`);
  });

  it("is INCOMPLETE, never PASS, when no checkpoint has an independent answer", async () => {
    const r = await run(tape(), providers({ states: [builder] }));
    expect(r.mismatches).toEqual([]);
    expect(r.verdict).toBe("INCOMPLETE");
    expect(r.states.independentCheckpoints).toBe(0);
    expect(r.conclusion).toContain("none of them answered by a provider that did not build the tape");
  });

  it("counts only the checkpoints that the independent provider really answered", async () => {
    const flaky: StateSource = { ...independent, since: PINNED + 1 };
    const r = await run(tape(), providers({ states: [flaky, builder] }));
    expect(r.verdict).toBe("PASS");
    expect(r.states.independentCheckpoints).toBe(1);
    expect(r.conclusion).toContain("1 of them answered by a provider that did not build the tape");
    const broken: StateSource = { ...independent, view: { ...independent.view, matrix: async () => Promise.reject(new Error("no state")) } };
    expect((await run(tape(), providers({ states: [broken, builder] }))).verdict).toBe("INCOMPLETE");
  });

  it("is INCOMPLETE without a second event list, without receipts, or without the events since the tape", async () => {
    expect((await run(tape(), providers({ logs: null }))).verdict).toBe("INCOMPLETE");
    expect((await run(tape(), providers({ receipts: [] }))).verdict).toBe("INCOMPLETE");
    const r = await run(tape(), providers({ since: async () => Promise.reject(new Error("pruned")) }));
    expect(r.verdict).toBe("INCOMPLETE");
    expect(r.eventList.notChecked.join()).toContain("events since the tape");
  });

  it("compares the events since the tape between both providers", async () => {
    const late = inRange(PINNED + 1, LIVE);
    const r = await run(tape(), providers({ newEvents: late.slice(1) }));
    expect(r.verdict).toBe("FAIL");
    expect(JSON.stringify(r.mismatches)).toContain(describe(toEvent(late[0]!)));
  });

  it("says so when whole blocks could only be read from the provider that built the tape", async () => {
    const base = providers().receipts[0]!;
    const noBlocks = { ...base, blocks: async () => Promise.reject(new Error("method not supported")) };
    const r = await run(tape(), providers({ receipts: [noBlocks, { ...base, name: "builder", independent: false }] }));
    expect(r.eventList).toMatchObject({ blocksIndependent: false });
    expect(r.conclusion).toContain("Whole blocks could only be compared with the provider that built the tape.");
  });
});

group("pairs (A5)", () => {
  it("reports distinct pairs apart from repeats, and never puts the repeated total in the conclusion", async () => {
    const r = await run();
    const { distinct, granted, neverGranted, repeats } = r.states.pairs;
    const all = r.states.checkpoints.reduce((n, c) => n + c.pairs, 0);
    expect(distinct).toBe(granted + neverGranted);
    expect(distinct + repeats).toBe(all);
    expect(granted).toBe(new Set(evs.flatMap((e) => (e.kind === "allow" && evs.some((x) => x.kind === "allow" && x.handle === e.handle && x.account === A("holder")) ? [`${e.handle}|${e.account}`] : []))).size);
    expect(r.conclusion).toContain(`${distinct.toLocaleString("en-US")} different (handle, account) pairs, ${granted} of them granted`);
    expect(r.conclusion).not.toContain(all.toLocaleString("en-US"));
  });
});

const saved = truth.filter((l) => l[0] <= PINNED);

group("tampering with any one event that concerns the holder (A4)", () => {
  const alter = (l: SlimLog): SlimLog => {
    const flip = (h: string) => (h.slice(0, -1) + (h.endsWith("0") ? "1" : "0")) as `0x${string}`;
    return l[6] === "0x" ? [l[0], l[1], l[2], l[3], l[4], [...l[5].slice(0, -1), flip(l[5].at(-1)!)], l[6]] : [l[0], l[1], l[2], l[3], l[4], l[5], flip(l[6])];
  };
  const kinds: Ev["kind"][] = ["allow", "public", "delegate", "revoke", "operator", "observer", "transfer"];

  it.each(kinds)("%s: dropped, altered, listed twice or out of order, the verdict is FAIL and names the event", async (kind) => {
    const at = saved.flatMap((l, i) => (toEvent(l).kind === kind ? [i] : []));
    expect(at.length).toBeGreaterThan(0);
    for (const i of at) {
      const l = saved[i]!;
      const j = i + 1 < saved.length ? i + 1 : i - 1;
      const swapped = [...saved];
      [swapped[i], swapped[j]] = [saved[j]!, l];
      const changes = { drop: saved.filter((_, k) => k !== i), alter: saved.map((x, k) => (k === i ? alter(x) : x)), duplicate: [...saved.slice(0, i + 1), l, ...saved.slice(i + 1)], reorder: swapped };
      for (const [name, logs] of Object.entries(changes)) {
        const r = await run(tape(logs), providers(), 3);
        const where = `${name} ${describe(toEvent(l))}`;
        expect(r.verdict, where).toBe("FAIL");
        const text = JSON.stringify(r.mismatches);
        expect(text.includes(describe(toEvent(l))) || (name === "reorder" && text.includes(describe(toEvent(saved[j]!)))), where).toBe(true);
      }
    }
  });
});

group("events at the edge of what concerns the holder (A4)", () => {
  const edge = new World()
    .transfer("T", "payer", "holder", "e1")
    .transfer("U", "payer", "holder", "e2")
    .tx((w) => w.operator("X", "holder", "op", 2 ** 48 - 1));
  const all = edge.events.map(encode);
  const mm = meta(["T", "U", "X"], ["T", "U", "X"]);
  const at = edge.block;
  const view = mockView(all.map(toEvent), mm.contracts);
  const upTo = (from: number, to: number) => all.filter((l) => l[0] >= from && l[0] <= to);
  const p: Providers = {
    states: [{ name: "other", independent: true, view }],
    since: async () => ({ block: at, hash: `0x${at.toString(16).padStart(64, "0")}`, timestamp: timeOf(at), logs: [], meta: mm }),
    logs: { name: "other", acl: async (f, t) => ({ logs: upTo(f, t).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }), tokens: async (ts, f, t) => ({ logs: upTo(f, t).filter((l) => ts.includes(l[4])), calls: 1 }) },
    receipts: [{ name: "other", independent: true, of: async (hs) => all.filter((l) => hs.includes(l[3])), blocks: async (bs) => all.filter((l) => bs.includes(l[0])) }],
  };
  const without = (i: number) => verifyWith(A("holder"), tapeOf(all.filter((_, k) => k !== i), at, mm), p, { checkpoints: 3, sampleBlocks: 0 });

  it("finds the only transfer of a token, although the rebuilt state no longer knows that token", async () => {
    const i = all.findIndex((l) => l[4] === A("U"));
    const r = await without(i);
    expect(r.verdict).toBe("FAIL");
    expect(JSON.stringify(r.mismatches)).toContain(describe(toEvent(all[i]!)));
  });

  it("known limit: does not see a lost event when the history holds nothing else of this holder on that token, and says so", async () => {
    const r = await without(all.findIndex((l) => l[4] === A("X")));
    expect(r.verdict).toBe("PASS");
    expect(r.covers.no.join(" ")).toMatch(/no other event of this address/);
  });

  // P5-A1: `scan` shows operators and observers on tokens that never reached the holder, so `verify` checks them.
  const early = new World()
    .transfer("T", "payer", "holder", "f1")
    .tx((w) => w.operator("X", "holder", "op", 2 ** 48 - 1))
    .tx((w) => w.operator("X", "holder", "op2", 2 ** 48 - 1))
    .tx((w) => w.observer("Y", "holder", "0", "watcher"));
  const list = early.events.map(encode);
  const mx = meta(["T", "X", "Y"], ["T", "X", "Y"]);
  const end = early.block;
  const range = (from: number, to: number) => list.filter((l) => l[0] >= from && l[0] <= to);
  const px = (silent: string[] = []): Providers => {
    const v = mockView(list.map(toEvent), mx.contracts);
    const quiet = (t: string) => silent.map(A).includes(t as never);
    const view = { ...v, operator: async (b: number, q: Parameters<typeof v.operator>[1]) => (await v.operator(b, q)).map((x, i) => (quiet(q[i]!.token) ? null : x)), observer: async (b: number, q: Parameters<typeof v.observer>[1]) => (await v.observer(b, q)).map((x, i) => (quiet(q[i]!.token) ? null : x)) };
    return {
      states: [{ name: "other", independent: true, view }],
      since: async () => ({ block: end, hash: `0x${end.toString(16).padStart(64, "0")}`, timestamp: timeOf(end), logs: [], meta: mx }),
      logs: { name: "other", acl: async (f, t) => ({ logs: range(f, t).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }), tokens: async (ts, f, t) => ({ logs: range(f, t).filter((l) => ts.includes(l[4])), calls: 1 }) },
      receipts: [{ name: "other", independent: true, of: async (hs) => list.filter((l) => hs.includes(l[3])), blocks: async (bs) => list.filter((l) => bs.includes(l[0])) }],
    };
  };
  const check = (logs: SlimLog[], p = px()) => verifyWith(A("holder"), tapeOf(logs, end, mx), p, { checkpoints: 4, sampleBlocks: 0 });

  it("checks operators and observers on tokens that never reached the holder", async () => {
    const ok = await check(list);
    expect(ok.mismatches).toEqual([]);
    expect(ok.verdict).toBe("PASS");
    const of = (kind: string, n = 0) => list.filter((l) => toEvent(l).kind === kind)[n]!;
    for (const lost of [of("operator", 0), of("operator", 1)]) {
      const r = await check(list.filter((l) => l !== lost));
      expect(r.verdict).toBe("FAIL");
      expect(JSON.stringify(r.mismatches)).toContain(describe(toEvent(lost)));
    }
    const [o, w] = [of("operator"), of("observer")];
    for (const [l, changed] of [[o, encode({ ...toEvent(o), until: 5 } as Ev)], [w, encode({ ...toEvent(w), current: A("someone") } as Ev)]] as const) {
      const r = await check(list.map((x) => (x === l ? changed : x)));
      expect(r.verdict).toBe("FAIL");
      expect(r.mismatches.map((m2) => m2.check)).toContain(l === o ? "operator" : "observer");
    }
  });

  it("names a contract that claims a permission but does not answer, and never counts it as checked", async () => {
    const r = await check(list, px(["X"]));
    expect(r.verdict).toBe("PASS");
    expect(r.states.noAnswer).toEqual([{ token: A("X"), held: false }]);
    expect(r.conclusion).toMatch(/1 contract claims a permission for this address but does not answer when asked/);
  });

  it("is INCOMPLETE if a token that the holder has does not answer", async () => {
    const r = await check([...list], px(["T"]));
    expect(r.verdict).toBe("INCOMPLETE");
    expect(r.eventList.notChecked.join(" ")).toMatch(/operators/);
  });
});

group("the --tamper option", () => {
  it.each(["allow", "public", "delegate", "revoke", "operator", "observer", "transfer"])("can change one %s event of the holder, and verify names it", async (event) => {
    const t = tamper(tape(), A("holder"), "drop", event);
    const r = await run(t.tape, providers(), 3);
    expect(saved.filter((l) => toEvent(l).kind === event).map((l) => describe(toEvent(l)))).toContain(t.event);
    expect(r.verdict).toBe("FAIL");
    expect(JSON.stringify(r.mismatches)).toContain(t.event);
  });
  it("refuses an event kind that does not exist or that the holder does not have", () => {
    expect(() => tamper(tape(), A("holder"), "drop", "nonsense")).toThrow(/--event must be one of/);
    expect(() => tamper(tape(), A("stranger"), "drop", "delegate")).toThrow(/no delegate event/);
  });
});
