import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { checkSite, extend, extendWith, published, requireContains, savedDisclosures, startFrom, updateDisclosures, writeSite, type Get, type JobSources, type Published } from "../commands/site.js";
import { eventsSince } from "../commands/tape.js";
import { toEvent } from "../core/events.js";
import { pack, unpack } from "../core/pack.js";
import { reduce } from "../core/reducer.js";
import type { Basis } from "../core/report.js";
import { bucketOf, BUCKETS, fromBucket, fromOwn, MAX_BUCKET, MAX_EVENTS, ownFile, siteFiles, type Bucket, type OwnFile, type SiteIndex } from "../core/site.js";
import { indexHistory } from "../core/slice.js";
import { appendSegment, hashLogs, mergeSegments, readTape, writeTape, type Tape } from "../core/tape.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import { readMeta } from "../lib/meta.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import type { SlimLog } from "../lib/windows.js";
import { A, encode, FOREVER, meta, World } from "./world.js";

const DEPLOY = Number(CHAIN.aclDeployBlock);
const hashOf = (b: number): Hex => `0x${b.toString(16).padStart(64, "0")}`;
const root = mkdtempSync(join(tmpdir(), "heimdall-job-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const dir = () => join(root, String(n++));

const world = new World();
world.block = DEPLOY;
world.transfer("T", "payer", "holder", "a1").tx((w) => w.operator("T", "holder", "op", 2 ** 48 - 1));
const SAVED = world.block + 3;
world.block = SAVED + 2;
world.transfer("T", "holder", "shop", "a2").tx((w) => w.delegate("holder", "bob", "T", FOREVER)).tx((w) => w.operator("U", "newcomer", "op", 2 ** 48 - 1));
const MIDDLE = world.block + 1;
world.block = MIDDLE + 1;
world.tx((w) => w.delegate("holder", "bob", "T", 0n)).transfer("T", "payer", "holder", "a3");
const END = world.block + 2;
const truth = world.events.map(encode);
const m = meta(["T"], ["T", "U"]);

const raw = (l: SlimLog): RawLog => ({ blockNumber: `0x${l[0].toString(16)}`, transactionIndex: `0x${l[1].toString(16)}`, logIndex: `0x${l[2].toString(16)}`, transactionHash: l[3], address: l[4], topics: l[5], data: l[6], blockHash: hashOf(l[0]) });
const upgraded = raw([DEPLOY, 0, 0, hashOf(DEPLOY), CHAIN.acl.toLowerCase() as Hex, [TOPIC.UPGRADED], "0x"]);
const source = (name: string, list: SlimLog[], head: number, o: Partial<Rpc> = {}): Source => {
  const rpc: Rpc = {
    chainId: async () => 97,
    blockNumber: async () => BigInt(head),
    getBlockHeader: async (b) => ({ number: b, hash: hashOf(Number(b)), timestamp: b }),
    call: async () => "0x",
    getCode: async (a, b) => (b !== "latest" && Number(b) < DEPLOY ? "0x" : m.contracts.includes(a) || a.toLowerCase() === CHAIN.acl.toLowerCase() ? "0x6001" : "0x"),
    getLogs: async (f, from, to) =>
      [upgraded, ...list.map(raw)].filter((l) => {
        const b = BigInt(l.blockNumber);
        const t = f.topics[0];
        return b >= from && b <= to && (!f.address || [f.address].flat().some((a) => a.toLowerCase() === l.address)) && (!t || [t].flat().includes(l.topics[0]!));
      }),
    ...o,
  };
  return { name, rpc, window: 1_000n, concurrency: 2, cache: join(dir(), name), openLogs: true };
};
const sources = (head: number, o: { builder?: SlimLog[]; acl?: SlimLog[]; tokens?: SlimLog[] } = {}): JobSources => ({ builder: source("thirdweb", o.builder ?? truth, head), acl: [source("publicnode", o.acl ?? truth, head)], tokens: source("sentio", o.tokens ?? truth, head) });

const upTo = (b: number) => truth.filter((l) => l[0] <= b);
const saved = (): Tape => appendSegment(null, upTo(SAVED), { block: SAVED, hash: hashOf(SAVED), timestamp: SAVED }, m, "RPC", dir());
/** Everything a visitor or the next run could download. */
const publish = (p: Published) => {
  const site = dir();
  writeSite(p, join(site, "data"), { labels: {} });
  return site;
};
const getOf = (site: string, change: (path: string, b: Buffer) => Buffer | null = (_, b) => b): Get => async (path) => (existsSync(join(site, path)) ? change(path, readFileSync(join(site, path))) : null);
const read = (path: string) => JSON.parse(gunzipSync(readFileSync(path)).toString("utf8"));
const first = async () => publish(await extend(startFrom(saved(), null), sources(MIDDLE)));

describe("the data job (P5-B1)", () => {
  it("extends the repository's history, then its own published one, and ends with the same history as one long download", async () => {
    const site = await first();
    const one = checkSite(join(site, "data"), saved(), 1);
    expect(one.compared).toBe(one.holders - 1); // T is a token, so it has no file
    const old = (await published(getOf(site), dir()))!;
    expect(old.tape.manifest.pinned.block).toBe(MIDDLE);
    const next = await extend(startFrom(saved(), old), sources(END));
    const site2 = publish(next);
    checkSite(join(site2, "data"), old.tape, 1);
    const tape = readTape(join(site2, "data", "tape"));
    expect(tape.logs).toEqual(truth);
    expect(tape.manifest.sha256).toBe(hashLogs(truth));
    const index = JSON.parse(readFileSync(join(site2, "data", "index.json"), "utf8")) as SiteIndex;
    // One range, from the first block after the repository's history, not one entry per hour.
    expect(index.checked).toEqual([{ from: SAVED + 1, to: END, events: truth.length - upTo(SAVED).length, acl: "publicnode", tokens: "sentio" }]);
    expect(index.builtFrom).toEqual(["RPC", "thirdweb"]);
  });

  // Found on the real site on 23 Dec 2026: a smart wallet that was paid before it existed stayed "a wallet" there for ever.
  it("an address that gets its code later becomes a contract, as in one long download", async () => {
    const late = A("holder");
    const at = (head: number, from: number) => {
      const p = sources(head);
      for (const s of [p.builder, p.tokens]) {
        const { getCode } = s.rpc;
        s.rpc.getCode = async (a, b) => (a.toLowerCase() === late && b !== "latest" && Number(b) >= from ? "0x6001" : getCode(a, b));
      }
      return p;
    };
    const one = await extend(startFrom(saved(), null), at(MIDDLE, MIDDLE + 1));
    expect(one.tape.meta.contracts).not.toContain(late);
    const site = publish(one);
    const two = await extend(startFrom(saved(), (await published(getOf(site), dir()))!), at(END, MIDDLE + 1));
    expect(two.tape.meta.contracts).toEqual((await readMeta(at(END, MIDDLE + 1).builder.rpc, truth, BigInt(END))).contracts);
    expect(two.tape.meta.contracts).toContain(late);
    const apart = at(END, MIDDLE + 1);
    apart.tokens = sources(END).tokens;
    await expect(extend(startFrom(saved(), one), apart)).rejects.toThrow(/disagree about which addresses are contracts/);
    // The command line's own way to read on from the saved history.
    expect((await eventsSince(saved(), at(END, MIDDLE + 1).builder)).meta).toEqual(two.tape.meta);
  });

  it("writes a file for an address that only gave a permission, and lists every address", async () => {
    const site = await first();
    const a = A("newcomer");
    const b = read(join(site, "data", bucketOf(a))) as Bucket;
    expect(b.holders[a]).toBe(1);
    expect(fromBucket(b, a, {} as Basis)!.logs.map(toEvent)).toMatchObject([{ kind: "operator", holder: a }]);
  });

  it("starts from the repository if nothing was ever published, and stops if the site is broken", async () => {
    expect(await published(async () => null, dir())).toBeNull();
    await expect(published(async () => Promise.reject(new Error("HTTP 503")), dir())).rejects.toThrow("503");
    const site = await first();
    await expect(published(getOf(site, (p, b) => (p.includes("events-") ? null : b)), dir())).rejects.toThrow(/missing from the published site/);
  });

  it("keeps the number of history files small without changing the hash, and leaves a full one alone", () => {
    let t = saved();
    const d = dir();
    mkdirSync(d);
    for (let b = SAVED + 1; b <= SAVED + 9; b++) t = { ...t, logs: upTo(b), manifest: { ...t.manifest, pinned: { ...t.manifest.pinned, block: b }, events: upTo(b).length, sha256: hashLogs(upTo(b)), segments: [...t.manifest.segments, { file: `events-${b}-${b}.ndjson.gz`, from: b, to: b, events: truth.filter((l) => l[0] === b).length }] } };
    expect(mergeSegments(t).manifest.segments).toMatchObject([{ from: DEPLOY, to: SAVED + 9, events: upTo(SAVED + 9).length }]);
    const most = upTo(SAVED).length;
    const merged = mergeSegments(t, most);
    expect(merged.manifest.segments[0]).toMatchObject({ from: DEPLOY, events: most });
    expect(merged.manifest.segments.length).toBeGreaterThan(1);
    expect(merged.manifest.segments.every((x, i, all) => x.events <= most && (i === 0 || x.from === all[i - 1]!.to + 1))).toBe(true);
    expect(merged.manifest.sha256).toBe(t.manifest.sha256);
    expect(mergeSegments(merged, most)).toEqual(merged);
    const out = dir();
    expect(readTape((writeTape(t, out), out)).logs).toEqual(upTo(SAVED + 9));
  });
});

describe("the data job refuses to publish what does not add up (P5-B2)", () => {
  const news = truth.filter((l) => l[0] > SAVED && l[0] <= MIDDLE);
  const flip = (l: SlimLog): SlimLog => [l[0], l[1], l[2], l[3], l[4], [...l[5].slice(0, 2), ...l[5].slice(2).map((t) => `${t.slice(0, -1)}${t.endsWith("1") ? "2" : "1"}` as Hex)], l[6]];

  it.each(["builder", "acl", "tokens"] as const)("if %s leaves out, adds or changes any new event", async (who) => {
    const acl = CHAIN.acl.toLowerCase();
    const mine = news.filter((l) => who === "builder" || (l[4] === acl) === (who === "acl"));
    expect(mine.length).toBeGreaterThan(0);
    for (const l of mine) {
      const without = truth.filter((x) => x !== l);
      for (const list of [without, [...truth, [l[0], l[1], l[2] + 50, l[3], l[4], l[5], l[6]] as SlimLog], truth.map((x) => (x === l ? flip(x) : x))]) {
        await expect(extend(startFrom(saved(), null), sources(MIDDLE, { [who]: list }))).rejects.toThrow(/differ between providers, so nothing is published/);
      }
    }
  });

  it("if the two lists of disclosures differ", async () => {
    const c = CHAIN.disclosureContracts[0]!.toLowerCase() as Hex;
    const event: SlimLog = [MIDDLE, 0, 0, hashOf(MIDDLE), c, [TOPIC.CANCELLED], "0x"];
    const start = () => ({ ...startFrom(saved(), null), disclosures: { block: SAVED, logs: [] } });
    const good = await extend(start(), sources(MIDDLE, { acl: [...truth, event], tokens: [...truth, event] }));
    expect(good.disclosures).toEqual({ block: MIDDLE, logs: [event] });
    for (const o of [{ acl: [...truth, event] }, { tokens: [...truth, event] }]) await expect(extend(start(), sources(MIDDLE, o))).rejects.toThrow(/disclosure.*differ between providers/);
  });

  const opened: SlimLog = [SAVED + 1, 0, 0, hashOf(1), deployments().ScopedDisclosure!.address.toLowerCase() as Hex, [TOPIC.OPENED, hashOf(1), hashOf(2), hashOf(3)], "0x"];
  it("the list of disclosures in the repository: kept only if two providers agree, and the job continues from it", async () => {
    const path = join(dir(), "disclosures.json");
    mkdirSync(dirname(path), { recursive: true });
    const start = { block: SAVED, logs: [] };
    writeFileSync(path, JSON.stringify(start));
    const [a, b, without] = [source("a", [opened], END), source("b", [opened], END), source("c", [], END)];
    await expect(updateDisclosures([a, without], MIDDLE, path)).rejects.toThrow(/1 new disclosure event differ/);
    await expect(updateDisclosures([a], MIDDLE, path)).rejects.toThrow(/fewer than two providers/);
    expect(savedDisclosures(path)).toEqual(start);
    expect(await updateDisclosures([a, b], MIDDLE, path)).toEqual({ block: MIDDLE, logs: [opened] });
    expect(startFrom(saved(), null, savedDisclosures(path)).disclosures).toEqual({ block: MIDDLE, logs: [opened] });
  });
  it("if a disclosure disappeared from the published list", () => {
    const t = saved();
    const tape = { ...t, manifest: { ...t.manifest, pinned: { ...t.manifest.pinned, block: END } } };
    const site = (logs: SlimLog[]): Published => ({ tape, checked: [], disclosures: { block: END, logs } });
    const repo = { block: MIDDLE, logs: [opened] };
    expect(startFrom(saved(), site([opened]), repo).disclosures.block).toBe(END);
    expect(() => startFrom(saved(), site([]), repo)).toThrow(/Events never disappear/);
  });
  it("asks the next provider if one cannot answer, and never the one that supplied the events", async () => {
    // The job waits half a minute for a gateway that has lost its history. Here a second takes 5 ms.
    const real = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (f: () => void, ms = 0) => real(f, ms / 200));
    const broken = source("publicnode", truth, MIDDLE, { getLogs: async () => Promise.reject(new Error("pruned history unavailable")) });
    const p = { ...sources(MIDDLE), acl: [broken, source("sentio", truth, MIDDLE)] };
    const r = await extend(startFrom(saved(), null), p);
    expect(r.checked).toMatchObject([{ acl: "sentio", tokens: "sentio" }]);
    await expect(extend(startFrom(saved(), null), { ...p, acl: [broken] })).rejects.toThrow(/no provider could confirm/);
    await expect(extend(startFrom(saved(), null), { ...p, acl: [p.builder] })).rejects.toThrow(/cannot confirm its own events/);
    vi.unstubAllGlobals();
  });

  it("without its collector, the next one collects, and a provider that wants names confirms every contract", async () => {
    const used = new Error("it has no free requests left for 382 minutes");
    const dead = { ...sources(MIDDLE), builder: source("thirdweb", truth, MIDDLE, { getLogs: async () => Promise.reject(used) }) };
    const asked: number[] = [];
    const named = (list: SlimLog[]): Source => {
      const s = source("publicnode", list, MIDDLE);
      const { getLogs } = s.rpc;
      s.rpc.getLogs = async (f, a, b) => {
        if (!f.address) throw new Error("please name an address");
        asked.push([f.address].flat().length);
        return getLogs(f, a, b);
      };
      return { ...s, openLogs: false };
    };
    const plan = (o: { by?: SlimLog[]; from?: SlimLog[] } = {}): JobSources => ({ builder: source("sentio", o.from ?? truth, MIDDLE), acl: [named(o.by ?? truth)], tokens: named(o.by ?? truth) });
    const whole = await extend(startFrom(saved(), null), sources(MIDDLE));
    const r = await extendWith(startFrom(saved(), null), [dead, plan()]);
    expect(r.tape.manifest.sha256).toBe(whole.tape.manifest.sha256);
    expect(r.checked).toMatchObject([{ acl: "publicnode", tokens: "publicnode" }]);
    expect(Math.max(...asked)).toBeLessThanOrEqual(10);
    const fresh = truth.filter((l) => l[0] > SAVED && l[0] <= MIDDLE);
    for (const gone of fresh) {
      const list = truth.filter((l) => l !== gone);
      await expect(extendWith(startFrom(saved(), null), [dead, plan({ by: list })])).rejects.toThrow(/differ between providers/);
      const without = extendWith(startFrom(saved(), null), [dead, plan({ from: list })]);
      // The limit of asking by name: U's first event ever, and U never gave anybody access. No name leads to it.
      if (toEvent(gone).kind === "operator") expect((await without).tape.manifest.events).toBe(whole.tape.manifest.events - 1);
      else await expect(without).rejects.toThrow(/differ between providers/);
    }
    // a contradiction in the first plan is final
    const seen = asked.length;
    await expect(extendWith(startFrom(saved(), null), [sources(MIDDLE, { tokens: truth.filter((l) => l !== fresh.find((x) => x[4] !== CHAIN.acl.toLowerCase())) }), plan()])).rejects.toThrow(/differ between providers/);
    expect(asked).toHaveLength(seen);
  }, 60_000);

  it("if no set of providers can do it, it says for each one why, on one line (P7-A)", async () => {
    const without = (name: string, why: string) => ({ ...sources(MIDDLE), builder: source(name, truth, MIDDLE, { getLogs: async () => Promise.reject(new Error(why)) }) });
    const r = extendWith(startFrom(saved(), null), [without("thirdweb", "it has no free requests left for 12 minutes"), without("other", "no free requests left\n::error::x")]);
    await expect(r).rejects.toThrow(/^no set of providers could supply and confirm the new events, so nothing is published\. thirdweb with sentio: .*it has no free requests left for 12 minutes.*\. other with sentio: .*no free requests left ::error::x.*$/);
  });

  it("if a provider follows another chain, at the last published block or at the new one", async () => {
    for (const bad of [SAVED, MIDDLE]) {
      const p = sources(MIDDLE);
      p.builder.rpc.getBlockHeader = async (b) => ({ number: b, hash: Number(b) === bad ? hashOf(1) : hashOf(Number(b)), timestamp: b });
      await expect(extend(startFrom(saved(), null), p)).rejects.toThrow(/block/);
    }
  });

  it("if a published file was changed on the way", async () => {
    const site = await first();
    const change = (f: (logs: SlimLog[]) => SlimLog[]) => (p: string, b: Buffer) => (p.includes("events-") ? gzipSync(JSON.stringify(pack(f(unpack(JSON.parse(gunzipSync(b).toString("utf8"))))))) : b);
    await expect(published(getOf(site, change((l) => l)), dir())).resolves.not.toBeNull();
    await expect(published(getOf(site, change((l) => l.slice(1))), dir())).rejects.toThrow(/do not match its hash/);
    await expect(published(getOf(site, change((l) => l.map((x, i) => (i ? x : [x[0], x[1], x[2] + 1, x[3], x[4], x[5], x[6]])))), dir())).rejects.toThrow(/do not match its hash/);
    await expect(published(getOf(site, (p, b) => (p.includes("events-") ? gzipSync(gunzipSync(b).toString("utf8").replace('"w":"', '"w":"AA')) : b)), dir())).rejects.toThrow(/do not match its hash/);
    await expect(published(getOf(site, (p, b) => (p.includes("meta-") ? Buffer.from(b.toString().replace("T", "X")) : b)), dir())).rejects.toThrow(/does not match its hash/);
    await expect(published(getOf(site, (p, b) => (p.endsWith("manifest.json") ? Buffer.from(b.toString().replace("events-", "../events-")) : b)), dir())).rejects.toThrow(/outside its folder/);
  });

  it("if an event disappeared, even when all hashes were made to fit", async () => {
    const site = await first();
    const good = (await published(getOf(site), dir()))!;
    for (const i of [0, good.tape.logs.length - 1]) {
      const logs = good.tape.logs.filter((_, k) => k !== i);
      const shorter: Tape = { ...good.tape, logs, manifest: { ...good.tape.manifest, events: logs.length, sha256: hashLogs(logs) } };
      expect(() => requireContains(shorter, good.tape, "the published history")).toThrow(/Events never disappear/);
    }
    // Within its own blocks the repository decides: what the site lost there comes back, and an event that only the site has is refused.
    const site2 = (logs: SlimLog[]) => ({ ...good, tape: { ...good.tape, logs, manifest: { ...good.tape.manifest, events: logs.length, sha256: hashLogs(logs) } } });
    expect(startFrom(saved(), site2(good.tape.logs.slice(1))).tape.logs).toEqual(good.tape.logs);
    const [one, ...rest] = good.tape.logs;
    expect(() => startFrom(saved(), site2([[one![0], one![1], one![2] + 1, ...one!.slice(3)] as SlimLog, ...rest]))).toThrow(/not in the history of the repository/);
    expect(() => requireContains(saved(), good.tape, "the published history")).toThrow(/ends at block/);
  });

  it("if a written file is not what the history says", async () => {
    const site = await first();
    const data = join(site, "data");
    const file = join(data, bucketOf(A("holder")));
    const good = readFileSync(file);
    const put = (f: (x: Bucket) => void) => {
      const x = JSON.parse(gunzipSync(good).toString("utf8"));
      f(x);
      writeFileSync(file, gzipSync(JSON.stringify(x)));
    };
    expect(checkSite(data, null, 1).holders).toBeGreaterThan(0);
    put((x) => x.rows[A("holder")]!.pop());
    expect(() => checkSite(data, null, 1)).toThrow(/is not from this history/);
    put((x) => (x.events = pack(unpack(x.events).map((l) => (toEvent(l).kind === "operator" ? flip(l) : l)))));
    expect(() => checkSite(data, null, 1)).toThrow(/gives another report/);
    put((x) => (x.block += 1));
    expect(() => checkSite(data, null, 1)).toThrow(/is not from this history/);
    put((x) => delete x.holders[A("holder")]);
    expect(() => checkSite(data, null, 1)).toThrow(/addresses are listed, but there should be/);
  });
});

describe("the size of the published files (P6-A1)", () => {
  // Three addresses with the same first digits: a neighbour with many events must not make everyone else's file slow.
  const [quiet, loud, huge] = ["1", "2", "3"].map((x) => `0xabc${x.repeat(37)}` as Hex);
  const x = new World();
  x.transfer("T", "payer", quiet!, "q1");
  for (let i = 0; i < 1_100; i++) x.tx((w) => w.allow("app", loud!, `l${i}`).allow("app", loud!, `m${i}`).allow("app", loud!, `n${i}`));
  for (let i = 0; i < MAX_EVENTS + 1; i++) x.tx((w) => w.allow("app", huge!, `h${i}`));
  const logs = x.events.map(encode);
  const asOf = { chainId: 97, block: x.block, blockHash: hashOf(1), timestamp: 1, tapeSha256: "a", metaSha256: "b", events: logs.length };
  const files = new Map(siteFiles(indexHistory(reduce(x.events), logs, x.events, meta(["T", "app"])), asOf, {}));
  it("a large holder leaves the bucket of its neighbours, and one that is too large has no file", () => {
    const b = files.get(bucketOf(quiet!)) as Bucket;
    expect(b.holders).toMatchObject({ [quiet!]: fromBucket(b, quiet!, asOf)!.logs.length, [loud!]: 3_300, [huge!]: -(MAX_EVENTS + 1) });
    expect(Object.keys(b.rows)).toEqual([quiet]);
    expect(unpack(b.events).length).toBeLessThan(MAX_BUCKET);
    expect(fromOwn(files.get(ownFile(loud!)) as OwnFile, asOf).logs).toHaveLength(3_300);
    expect(files.has(ownFile(huge!))).toBe(false);
  });
  it("does not go through everybody's permissions again for each address (found by the simulation of 31 January)", () => {
    const w = new World();
    for (let i = 0; i < 30; i++) w.operator("T", `holder ${i}`, "app", 9_999_999).delegate(`holder ${i}`, "app", "T", 9_999_999n);
    const ls = w.events.map(encode);
    const at = indexHistory(reduce(w.events), ls, w.events, meta(["T", "app"]));
    const passes = { operators: 0, delegations: 0 };
    for (const k of ["operators", "delegations"] as const) {
      const real = at.s[k].values.bind(at.s[k]) as () => never;
      at.s[k].values = () => (passes[k]++, real());
    }
    expect([...siteFiles(at, { ...asOf, block: w.block, events: ls.length }, {})].length).toBeGreaterThan(BUCKETS);
    expect(passes.operators).toBeLessThan(3);
    expect(passes.delegations).toBeLessThan(5);
  });
  it("there is a file for every first three digits, so that a missing one is never taken for an empty one", () => {
    expect([...files.keys()].filter((p) => p.startsWith("b/"))).toHaveLength(BUCKETS);
  });
});
