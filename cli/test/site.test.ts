import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { checkSite, extend, extendWith, published, requireContains, savedDisclosures, startFrom, updateDisclosures, writeSite, type Get, type JobSources, type Published } from "../commands/site.js";
import { toEvent } from "../core/events.js";
import type { SiteIndex } from "../core/site.js";
import { appendSegment, hashLogs, mergeSegments, readTape, type Tape } from "../core/tape.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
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
  writeSite(p, join(site, "data"), {});
  return site;
};
const getOf = (site: string, change: (path: string, b: Buffer) => Buffer | null = (_, b) => b): Get => async (path) => (existsSync(join(site, path)) ? change(path, readFileSync(join(site, path))) : null);
const first = async () => publish(await extend(startFrom(saved(), null), sources(MIDDLE), dir()));

describe("the data job (P5-B1)", () => {
  it("extends the repository's history, then its own published one, and ends with the same history as one long download", async () => {
    const site = await first();
    const one = checkSite(join(site, "data"), saved(), 1);
    expect(one.compared).toBe(one.holders);
    const old = (await published(getOf(site), dir()))!;
    expect(old.tape.manifest.pinned.block).toBe(MIDDLE);
    const next = await extend(startFrom(saved(), old), sources(END), dir());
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

  it("writes a file for an address that only gave a permission, and lists every address", async () => {
    const site = await first();
    const a = A("newcomer");
    expect(JSON.parse(readFileSync(join(site, "data", "holders", `${a}.json`), "utf8")).logs).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(site, "data", "names", `${a.slice(2, 4)}.json`), "utf8")).holders[a]).toBe(1);
  });

  it("starts from the repository if nothing was ever published, and stops if the site is broken", async () => {
    expect(await published(async () => null, dir())).toBeNull();
    await expect(published(async () => Promise.reject(new Error("HTTP 503")), dir())).rejects.toThrow("503");
    const site = await first();
    await expect(published(getOf(site, (p, b) => (p.includes("events-") ? null : b)), dir())).rejects.toThrow(/missing from the published site/);
  });

  it("keeps the number of files small without changing the hash", () => {
    let t = saved();
    const d = dir();
    mkdirSync(d);
    for (let b = SAVED + 1; b <= SAVED + 9; b++) t = { ...t, logs: upTo(b), manifest: { ...t.manifest, pinned: { ...t.manifest.pinned, block: b }, events: upTo(b).length, sha256: hashLogs(upTo(b)), segments: [...t.manifest.segments, { file: `events-${b}-${b}.ndjson.gz`, from: b, to: b, events: truth.filter((l) => l[0] === b).length }] } };
    const merged = mergeSegments(t);
    expect(merged.manifest.segments).toHaveLength(6);
    expect(merged.manifest.segments.at(-1)).toMatchObject({ from: SAVED + 5, to: SAVED + 9 });
    expect(merged.manifest.sha256).toBe(t.manifest.sha256);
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
        const out = dir();
        await expect(extend(startFrom(saved(), null), sources(MIDDLE, { [who]: list }), out)).rejects.toThrow(/differ between providers, so nothing is published/);
        expect(existsSync(join(out, "manifest.json"))).toBe(false);
      }
    }
  });

  it("if the two lists of disclosures differ", async () => {
    const c = CHAIN.disclosureContracts[0]!.toLowerCase() as Hex;
    const event: SlimLog = [MIDDLE, 0, 0, hashOf(MIDDLE), c, [TOPIC.CANCELLED], "0x"];
    const start = () => ({ ...startFrom(saved(), null), disclosures: { block: SAVED, logs: [] } });
    const good = await extend(start(), sources(MIDDLE, { acl: [...truth, event], tokens: [...truth, event] }), dir());
    expect(good.disclosures).toEqual({ block: MIDDLE, logs: [event] });
    for (const o of [{ acl: [...truth, event] }, { tokens: [...truth, event] }]) await expect(extend(start(), sources(MIDDLE, o), dir())).rejects.toThrow(/disclosure.*differ between providers/);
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
    const site = (logs: SlimLog[]): Published => ({ tape: saved(), checked: [], disclosures: { block: END, logs } });
    const repo = { block: MIDDLE, logs: [opened] };
    expect(startFrom(saved(), site([opened]), repo).disclosures.block).toBe(END);
    expect(() => startFrom(saved(), site([]), repo)).toThrow(/Events never disappear/);
  });
  it("asks the next provider if one cannot answer, and never the one that supplied the events", async () => {
    const broken = source("publicnode", truth, MIDDLE, { getLogs: async () => Promise.reject(new Error("pruned history unavailable")) });
    const p = { ...sources(MIDDLE), acl: [broken, source("sentio", truth, MIDDLE)] };
    const r = await extend(startFrom(saved(), null), p, dir());
    expect(r.checked).toMatchObject([{ acl: "sentio", tokens: "sentio" }]);
    await expect(extend(startFrom(saved(), null), { ...p, acl: [broken] }, dir())).rejects.toThrow(/no provider could confirm/);
    await expect(extend(startFrom(saved(), null), { ...p, acl: [p.builder] }, dir())).rejects.toThrow(/cannot confirm its own events/);
  }, 60_000);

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
    const whole = await extend(startFrom(saved(), null), sources(MIDDLE), dir());
    const r = await extendWith(startFrom(saved(), null), [dead, plan()], dir());
    expect(r.tape.manifest.sha256).toBe(whole.tape.manifest.sha256);
    expect(r.checked).toMatchObject([{ acl: "publicnode", tokens: "publicnode" }]);
    expect(Math.max(...asked)).toBeLessThanOrEqual(10);
    const fresh = truth.filter((l) => l[0] > SAVED && l[0] <= MIDDLE);
    for (const gone of fresh) {
      const list = truth.filter((l) => l !== gone);
      await expect(extendWith(startFrom(saved(), null), [dead, plan({ by: list })], dir())).rejects.toThrow(/differ between providers/);
      const without = extendWith(startFrom(saved(), null), [dead, plan({ from: list })], dir());
      // The limit of asking by name: U's first event ever, and U never gave anybody access. No name leads to it.
      if (toEvent(gone).kind === "operator") expect((await without).tape.manifest.events).toBe(whole.tape.manifest.events - 1);
      else await expect(without).rejects.toThrow(/differ between providers/);
    }
    // a contradiction in the first plan is final
    const seen = asked.length;
    await expect(extendWith(startFrom(saved(), null), [sources(MIDDLE, { tokens: truth.filter((l) => l !== fresh.find((x) => x[4] !== CHAIN.acl.toLowerCase())) }), plan()], dir())).rejects.toThrow(/differ between providers/);
    expect(asked).toHaveLength(seen);
  }, 60_000);

  it("if a provider follows another chain, at the last published block or at the new one", async () => {
    for (const bad of [SAVED, MIDDLE]) {
      const p = sources(MIDDLE);
      p.builder.rpc.getBlockHeader = async (b) => ({ number: b, hash: Number(b) === bad ? hashOf(1) : hashOf(Number(b)), timestamp: b });
      await expect(extend(startFrom(saved(), null), p, dir())).rejects.toThrow(/block/);
    }
  });

  it("if a published file was changed on the way", async () => {
    const site = await first();
    const change = (f: (text: string) => string) => (p: string, b: Buffer) => (p.includes("events-") ? gzipSync(f(gunzipSync(b).toString("utf8"))) : b);
    await expect(published(getOf(site, change((t) => t.split("\n").slice(1).join("\n"))), dir())).rejects.toThrow(/do not match its hash/);
    await expect(published(getOf(site, change((t) => t.replace(/0/, "1"))), dir())).rejects.toThrow(/do not match its hash/);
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
    const logs = good.tape.logs.slice(1);
    expect(() => startFrom(saved(), { ...good, tape: { ...good.tape, logs, manifest: { ...good.tape.manifest, events: logs.length, sha256: hashLogs(logs) } } })).toThrow(/the history in the repository/);
    expect(() => requireContains(saved(), good.tape, "the published history")).toThrow(/ends at block/);
  });

  it("if a written file is not what the history says", async () => {
    const site = await first();
    const data = join(site, "data");
    const file = join(data, "holders", `${A("holder")}.json`);
    const text = readFileSync(file, "utf8");
    const put = (f: (x: any) => void) => {
      const x = JSON.parse(text);
      f(x);
      writeFileSync(file, JSON.stringify(x));
    };
    expect(checkSite(data, null, 1).holders).toBeGreaterThan(0);
    put((x) => x.logs.pop());
    expect(() => checkSite(data, null, 1)).toThrow(/is not from this history/);
    put((x) => (x.logs = x.logs.map((l: SlimLog) => (toEvent(l).kind === "operator" ? flip(l) : l))));
    expect(() => checkSite(data, null, 1)).toThrow(/gives another report/);
    put((x) => (x.asOf.block += 1));
    expect(() => checkSite(data, null, 1)).toThrow(/is not from this history/);
  });
});
