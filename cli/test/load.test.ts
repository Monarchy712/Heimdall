import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { covers, extend, load, loadFresh, loadSaved, MAX_GAP, parseAddress, refresh, type GetJson, type View } from "../core/load.js";
import { unpack } from "../core/pack.js";
import { headlineOf, overview } from "../core/overview.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { clock, failing, hashOf, m, NEVER, node, NOW, siteOf, timeOf } from "./mocksite.js";
import type { Ev } from "../core/events.js";
import { bucketOf, ownFile, TOKENS, type Bucket } from "../core/site.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { A, encode, FOREVER, World } from "./world.js";

const holder = A("holder");
const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", NEVER)).transfer("U", "holder", "shop", "a2");
const CUT = w.block + 2;
w.block = CUT + 3;
w.tx((x) => x.delegate("holder", "bob", "T", FOREVER)).transfer("T", "payer", "holder", "a3").tx((x) => x.operator("T", "holder", "op", 0)).tx((x) => x.observer("T", "holder", "0", "watcher")).tx((x) => x.allow("holder", "auditor", "a1"));
w.tx((x) => x.delegate("newcomer", "carol", "T", FOREVER).operator("U", "newcomer", "op2", NEVER));
const HEAD = w.block + 4;
const run = (who: string, get = siteOf(w, CUT), events = [node("a", w, HEAD)], views = [node("b", w, HEAD), node("c", w, HEAD)], show?: (v: View) => void) => load(who, get, { events, views }, show, clock(HEAD));
const truth = (who: string) => exposure(reduce(w.events, HEAD), who, timeOf(HEAD), m);

describe("from an address to a checked result (P5-C1)", () => {
  it.each([["a provider that needs contract names", 1], ["one that takes any contract", null]])("shows the saved history first, then exactly what a full scan shows, with %s", async (_what, contracts) => {
    const steps: View[] = [];
    const v = await run(holder, undefined, [node("a", w, HEAD, { contracts })], undefined, (x) => steps.push(x));
    expect(steps.map((s) => s.phase)).toEqual(["saved", "current", "current"]);
    expect(steps[0]!.map.delegates).toEqual([]); // the delegation came later
    expect({ ...v.map, summary: { ...v.map.summary, mayBeOlder: 0, conclusion: "" } }).toEqual({ ...truth(holder), summary: { ...truth(holder).summary, conclusion: "" } });
    expect(v.check).toMatchObject({ by: "b", block: HEAD, registry: [A("T")] });
    expect(Object.values(v.check!.findings)).toEqual(v.plan.findings.map(() => true));
    expect(v.check!.balances.every((b) => b.same)).toBe(true);
    expect(v.failed).toEqual([]);
  });

  it("gives the report of the command line for the saved part", async () => {
    const s = await loadSaved(holder, siteOf(w, CUT));
    expect(s.report).toMatchObject({ asOf: { block: CUT, tapeSha256: "a" }, holder: getAddress(holder) });
    expect(s.report.summary).toEqual(exposure(reduce(w.events.filter((e) => e.block <= CUT), CUT), holder, timeOf(CUT), m).summary);
  });

  it("a wallet that is missing from the snapshot still shows permissions given since, on any known token", async () => {
    const v = await run(A("newcomer"));
    expect(v.saved.file).toBeNull();
    expect(v.map.delegates.map((d) => d.account)).toEqual([getAddress(A("carol"))]);
    expect(v.map.canMoveLater.map((d) => d.account)).toEqual([getAddress(A("op2"))]);
    expect(overview(v.map, v.plan).headline).toBe("2 permissions you can end now");
  });

  // On 23 Dec 2026, with a saved history 3 hours old, one visit asked PublicNode 300 questions. It refuses after about 230.
  it.each([["a provider that needs contract names", 10], ["one that takes any contract", null]])("asks once for each group of contracts and range, and keeps only what concerns the holder, with %s", async (_what, contracts) => {
    const x = new World();
    x.events = [...w.events];
    x.block = HEAD + 1;
    const givers = Array.from({ length: 24 }, (_, i) => `giver${i}`); // each gives somebody a value, so each may be a new token
    for (const g of givers) x.tx((t) => t.allow(g, "somebody", `v${g}`));
    x.transfer("T", "payer", "holder", "b1").transfer("T", "holder", "shop", "b2").transfer("T", "holder", "holder", "b3").transfer("T", "payer", "shop", "b4");
    x.tx((t) => t.operator("giver3", "holder", "op4", NEVER)).tx((t) => t.operator("T", "somebody", "holder", NEVER)).tx((t) => t.operator("T", "somebody", "op5", NEVER)).tx((t) => t.observer("U", "somebody", "0", "watcher"));
    const head = CUT + 12_000; // three ranges of 5,000 blocks
    const asked: { from: bigint; topics: number; address: string[] }[] = [];
    const a = node("a", x, head, { contracts });
    const { getLogs } = a.rpc;
    a.rpc.getLogs = async (f, from, to) => (asked.push({ from, topics: f.topics.length, address: [f.address ?? []].flat() }), getLogs(f, from, to));
    const fresh = await loadFresh(await loadSaved(holder, siteOf(w, CUT)), a, clock(head));

    const me = `0x${holder.slice(2).padStart(64, "0")}`;
    const concerns = (l: SlimLog) => l[0] > CUT && (l[4] === CHAIN.acl.toLowerCase() || l[5][0] === TOPIC.OBSERVER_SET || l[5].slice(1, 3).includes(me as Hex));
    expect(fresh.logs).toEqual(x.events.map(encode).filter(concerns));
    expect(fresh.logs.length).toBeLessThan(x.events.map(encode).filter((l) => l[0] > CUT).length); // something was left out
    const tokens = asked.filter((q) => q.topics);
    const groups = contracts === null ? 1 : Math.ceil(new Set(tokens.flatMap((q) => q.address)).size / contracts);
    expect(groups).toBe(contracts === null ? 1 : 3);
    expect(tokens).toHaveLength(3 * groups);
  });

  it("knows a token that first appears after the snapshot, and asks only for that one's name", async () => {
    const x = new World();
    x.events = [...w.events];
    x.block = HEAD + 1;
    x.transfer("N", "payer", "holder", "n1").tx((t) => t.operator("N", "holder", "op3", NEVER));
    const head = x.block + 1;
    for (const contracts of [null, 1]) {
      const a = node("a", x, head, { contracts, rpc: { getCode: async (c) => ([...m.contracts, A("N")].includes(c) ? "0x6001" : "0x") } });
      const v = await load(holder, siteOf(w, CUT), { events: [a], views: [] }, undefined, clock(head));
      expect(v.map.canMove).toMatchObject([{ token: "NEW", tokenAddress: getAddress(A("N")), account: getAddress(A("op3")) }]);
      expect(a.names).toBe(1);
    }
  });

  it("an address nobody ever used", async () => {
    const v = await run(A("nobody"));
    expect(overview(v.map, v.plan)).toMatchObject({ canEnd: 0, headline: "Nothing for you to end" });
    expect(v.map.summary.conclusion).toBe("This address has no confidential token history on this chain.");
  });

  it("a contract that holds tokens is scanned like any other address. A token, and an app without tokens, are no treasury (P6-A1)", async () => {
    const go = (who: string, world: World, at: number) => load(who, siteOf(world, at), { events: [node("a", world, at + 1)], views: [] }, undefined, clock(at + 1));
    const only = new World().transfer("T", "payer", "app", "a9");
    expect((await go(A("app"), only, only.block)).phase).toBe("current");
    const app = new World().transfer("T", "payer", "holder", "a1").tx((t) => t.allow("holder", "app", "a1"));
    await expect(go(A("app"), app, app.block)).rejects.toMatchObject({ code: "not a treasury", message: expect.stringMatching(/contract of an app.*scan 0x/) });
    await expect(go(A("T"), app, app.block)).rejects.toMatchObject({ code: "not a treasury", message: expect.stringMatching(/contract of a token.*Look up a holder/) });
    const gave = new World().tx((t) => t.allow("holder", "app", "a1")).tx((t) => t.delegate("app", "bob", "T", FOREVER));
    expect((await go(A("app"), gave, gave.block)).map.delegates).toHaveLength(1);
  });
});

describe("addresses as people type them", () => {
  const mixed = getAddress(holder);
  it("accepts small, capital and mixed letters, and spaces around", async () => {
    for (const a of [holder, `0x${holder.slice(2).toUpperCase()}`, mixed, `  ${mixed}\n`]) expect(parseAddress(a)).toBe(holder);
  });
  it("finds one wrong letter in a mixed-case address", () => {
    const i = [...mixed].findIndex((c, k) => k > 1 && /[a-zA-Z]/.test(c));
    const wrong = mixed.slice(0, i) + (mixed[i] === mixed[i]!.toUpperCase() ? mixed[i]!.toLowerCase() : mixed[i]!.toUpperCase()) + mixed.slice(i + 1);
    expect(() => parseAddress(wrong)).toThrow(/typing mistake/);
  });
  it.each(["", "0x123", "holder.eth", `${holder}00`, holder.slice(2)])("refuses %j", (x) => {
    expect(() => parseAddress(x)).toThrow(/not an address/);
  });
});

describe("when the saved history cannot be used, nothing is shown", () => {
  const change = (path: RegExp, f: (v: any) => unknown) => siteOf(w, CUT, (p, v) => (path.test(p) ? f(v) : v));
  it.each([
    ["the site does not answer", change(/index/, () => Promise.reject(new Error("offline"))), "no data"],
    ["the list of addresses is missing", change(/^b\//, () => null), "no data"],
    ["the site is updated all the time", change(/delegations/, (v) => ({ ...v, block: 1 })), "being updated"],
    ["the holder's file is missing although it is listed", change(/^b\//, (v) => ({ ...v, rows: {} })), "being updated"],
    ["the file lost an event", change(/^b\//, (v) => ({ ...v, rows: { [holder]: v.rows[holder].slice(1) } })), "damaged"],
    ["the packed events are cut off", change(/^b\//, (v) => ({ ...v, events: { ...v.events, w: v.events.w.slice(28) } })), "damaged"],
    ["the delegations are cut off", change(/delegations/, (v) => ({ ...v, events: { v: 1 } })), "damaged"],
    ["there are too many events", change(/^b\//, (v) => ({ ...v, holders: { [holder]: -43_353 } })), "too large"],
  ])("%s", async (_what, get, code) => {
    await expect(run(holder, get)).rejects.toMatchObject({ code });
  });
  it("a large holder has its own file, and it must be the right one", async () => {
    const { path, block, contracts, tokens, labels, events, rows } = (await siteOf(w, CUT)(bucketOf(holder))) as Bucket;
    const own = (o: object, there = true) => async (p: string) => (p === bucketOf(holder) ? { path, block, holders: { [holder]: rows[holder]!.length }, rows: {}, contracts, tokens, labels, events } : p === ownFile(holder) ? (there ? { block, holder, contracts, tokens, labels, events, ...o } : null) : siteOf(w, CUT)(p));
    const alone = unpack(events).length === rows[holder]!.length;
    expect(alone).toBe(true); // nobody else is in this bucket
    expect((await run(holder, own({}))).saved.report).toEqual((await run(holder)).saved.report);
    await expect(run(holder, own({ holder: A("bob") }))).rejects.toMatchObject({ code: "damaged" });
    await expect(run(holder, own({ block: 1 }))).rejects.toMatchObject({ code: "being updated" });
    await expect(run(holder, own({}, false))).rejects.toMatchObject({ code: "being updated" });
  });
  it("loads everything once more if the site changed in between", async () => {
    let first = true;
    const get: GetJson = async (path, again) => {
      const v = (await siteOf(w, CUT)(path)) as any;
      if (path === TOKENS && first && !again) return (first = false), { ...v, block: CUT - 1 };
      return v;
    };
    expect((await run(holder, get)).phase).toBe("current");
  });
  it("tells how to scan an address that is too large", async () => {
    await expect(run(holder, change(/^b\//, (v) => ({ ...v, holders: { [holder]: -43_353 } })))).rejects.toThrow(`43353 events, too many for a web page. That is normal for an app. It can also mean that somebody sent it many worthless events. The command line can scan it: npm run heimdall -- scan ${holder}`);
  });
});

describe("when providers fail", () => {
  it("uses the next one, and says so", async () => {
    const v = await run(holder, undefined, [failing("a"), node("c", w, HEAD)], [failing("b", "status 429 rate limit"), node("d", w, HEAD)]);
    expect(v).toMatchObject({ phase: "current", fresh: { by: "c" }, check: { by: "d" }, failed: [{ provider: "a", for: "new events", why: "it did not answer" }, { provider: "b", for: "the check", why: "it is too busy" }] });
  }, 60_000);

  it("shows only the saved history, and says that it is not current, if all of them fail", async () => {
    const v = await run(holder, undefined, [failing("a"), failing("c")]);
    expect(v).toMatchObject({ phase: "stale", fresh: null, check: null, asOf: { block: CUT }, stale: { text: expect.stringMatching(/changes after the saved history are missing/), failed: [{ provider: "a" }, { provider: "c" }] } });
    expect(v.map.canMove).toHaveLength(1);
  });

  it("does not load days of events into the page", async () => {
    const far = CUT + MAX_GAP + 1;
    const v = await load(holder, siteOf(w, CUT), { events: [node("a", w, far)], views: [node("b", w, far)] }, undefined, clock(far));
    expect(v).toMatchObject({ phase: "stale", stale: { text: expect.stringMatching(/more than a day old/) } });
  });

  it.each([
    ["leaves out events that are known to exist", { getLogs: async () => [] }, /does not return events/],
    ["follows another chain", { getBlockHeader: async (n: bigint) => ({ number: n, hash: hashOf(7), timestamp: BigInt(timeOf(HEAD)) }) }, /another block/],
    ["stopped an hour ago", { getBlockHeader: async (n: bigint) => ({ number: n, hash: hashOf(Number(n)), timestamp: BigInt(timeOf(HEAD) - 3_600) }) }, /60 minutes old/],
  ])("does not believe a provider that %s", async (_what, rpc, reason) => {
    const v = await run(holder, undefined, [node("bad", w, HEAD, { rpc }), node("c", w, HEAD)]);
    expect(v).toMatchObject({ phase: "current", fresh: { by: "c" }, failed: [{ provider: "bad", why: expect.stringMatching(reason) }] });
  });

  it("never lets the builder of the history, or the source of the new events, check the findings", async () => {
    const [builder, same] = [node("builder", w, HEAD), node("a", w, HEAD)];
    const v = await run(holder, undefined, undefined, [builder, same]);
    expect(v).toMatchObject({ phase: "current", check: null });
    expect([builder.asked, same.asked]).toEqual([0, 0]);
  });
});

describe("the check of what is on screen", () => {
  it("names a finding that the chain does not confirm", async () => {
    const v = await run(holder, undefined, undefined, [node("b", w, HEAD, { lie: "grant" })]);
    const past = v.plan.findings.filter((f) => f.can === "read past");
    expect(past.length).toBeGreaterThan(0);
    for (const f of v.plan.findings) expect(v.check!.findings[f.id]).toBe(f.can !== "read past");
  });
  it("sees that a payment is missing, because the balance is another one", async () => {
    const v = await run(holder, undefined, undefined, [node("b", w, HEAD, { lie: "balance" })]);
    expect(v.check!.balances).toEqual([{ token: A("T"), symbol: "T", same: false }, { token: A("U"), symbol: "U", same: false }]);
  });
});

describe("the holder's own transactions (P5-D3)", () => {
  const own = (n: number, e: object) => ({ logs: [encode({ block: HEAD + n, tx: 0, log: 0, hash: hashOf(HEAD + n), ...e } as Ev)], block: HEAD + n, timestamp: timeOf(HEAD + n) });
  const endDelegate = own(2, { kind: "revoke", delegator: holder, delegate: A("bob"), contract: A("T"), counter: 2n, oldExpiry: FOREVER });
  it("change the overview at once", async () => {
    const v = await run(holder);
    expect(overview(v.map, v.plan).canEnd).toBe(2);
    const after = extend(v, endDelegate);
    expect(after.map.delegates).toEqual([]);
    expect(overview(after.map, after.plan).headline).toBe("1 permission you can end now");
    expect(covers(v, HEAD + 2)).toBe(false);
    expect(covers(after, HEAD + 2)).toBe(true);
  });
  it("a second one does not bring back what the first one ended, and neither does reading the newest events again", async () => {
    const endObserver = own(5, { kind: "observer", token: A("T"), account: holder, previous: A("watcher"), current: A("0") });
    const v = extend(extend(await run(holder), endDelegate), endObserver);
    expect(overview(v.map, v.plan).headline).toBe("Nothing left for you to end");
    const again = await refresh(v, { events: [node("a", w, HEAD)] }, clock(HEAD)); // this node is still behind
    expect(overview(again.map, again.plan).headline).toBe("Nothing left for you to end");
  });
  it("do not stretch what was read: events of others up to that block are still unknown", async () => {
    expect(extend(await run(holder), endDelegate).asOf.block).toBe(HEAD);
  });
});

it("a permission that runs out before the check is over by then, and no contradiction", async () => {
  const x = new World().transfer("T", "payer", "short", "s1");
  const cut = x.block + 1;
  x.block += 2;
  x.tx((t) => t.operator("T", "short", "app", timeOf(x.block + 6)));
  const head = x.block + 2;
  const go = (checkedAt: number) => load(A("short"), siteOf(x, cut), { events: [node("a", x, head)], views: [node("b", x, checkedAt)] }, undefined, clock(head));
  const before = await go(head);
  expect([before.map.canMove.length, Object.values(before.check!.findings)]).toEqual([1, [true]]);
  const after = await go(head + 20);
  expect([after.map.canMove.length, Object.values(after.check!.findings)]).toEqual([0, []]);
  expect(after.asOf.block).toBe(head);
});

describe("the groups of the overview (P5-C3)", () => {
  it("does not say 'nothing' before the newest events are read: a permission may be among them", async () => {
    const steps: View[] = [];
    await run(A("newcomer"), undefined, undefined, undefined, (v) => steps.push(v));
    const heads = steps.map((v) => headlineOf(overview(v.map, v.plan), v.phase));
    expect(heads.map((h) => h.text)).toEqual(["Nothing found so far", "2 permissions you can end now", "2 permissions you can end now"]);
    expect(heads[0]!.note).toBe("in the saved history");
    const stale = await run(A("nobody"), undefined, [failing("a")]);
    expect(headlineOf(overview(stale.map, stale.plan), stale.phase)).toEqual({ text: "Nothing found so far", note: "in the saved history, and newer events are missing" });
  });
  it("lists an account with a standing permission there, and not under past amounts", async () => {
    const x = new World().transfer("T", "payer", "holder", "a1").tx((t) => t.delegate("holder", "bob", "T", FOREVER).allow("holder", "bob", "a1").allow("holder", "auditor", "a1"));
    const e = exposure(reduce(x.events), holder, NOW, m);
    const { fixPlan } = await import("../core/fix.js");
    const o = overview(e, fixPlan(e));
    expect(o.readNew).toMatchObject([{ account: getAddress(A("bob")), canEnd: 1, alsoPast: { can: "read past" } }]);
    expect(o.readPast.map((r) => r.account)).toEqual([getAddress(A("auditor"))]);
    expect(o).toMatchObject({ headline: "1 permission you can end now", detail: "1 account keeps past amounts for good." });
  });
  it("says that nothing is left when only past access remains", async () => {
    const x = new World().transfer("T", "payer", "holder", "a1").tx((t) => t.allow("holder", "auditor", "a1"));
    const e = exposure(reduce(x.events), holder, NOW, m);
    const { fixPlan } = await import("../core/fix.js");
    expect(overview(e, fixPlan(e)).headline).toBe("Nothing left for you to end");
  });
});
