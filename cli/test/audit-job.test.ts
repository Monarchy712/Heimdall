import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkSite, extend, extendWith, published, sizeOf, startFrom, writeSite, type Get, type JobSources, type Published } from "../commands/site.js";
import type { Ev } from "../core/events.js";
import { toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { loadFresh, loadSaved, result, type GetJson, type Provider } from "../core/load.js";
import { reportOf } from "../core/report.js";
import { bucketOf, siteFiles, type Bucket } from "../core/site.js";
import { indexHistory } from "../core/slice.js";
import { appendSegment, hashLogs, type Meta, type Tape } from "../core/tape.js";
import { TOPIC } from "../lib/abi.js";
import { checkBuild } from "../lib/build-check.js";
import { CHAIN } from "../lib/chains.js";
import { makeRpc, type Hex, type RawLog, type Rpc } from "../lib/rpc.js";
import { HAS_CODE } from "../lib/matrix-bytecode.js";
import { JOB_RPC, jobSources, type Source } from "../lib/sources.js";
import { downloadWindows, TOKEN_STREAM, type SlimLog } from "../lib/windows.js";
import { basis } from "../commands/scan.js";
import { A, encode, FOREVER, meta, World } from "./world.js";

const DEPLOY = Number(CHAIN.aclDeployBlock);
const hashOf = (b: number): Hex => `0x${b.toString(16).padStart(64, "0")}`;
const root = mkdtempSync(join(tmpdir(), "heimdall-audit-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const dir = () => join(root, String(n++));
const raw = (l: SlimLog): RawLog => ({ blockNumber: `0x${l[0].toString(16)}`, transactionIndex: `0x${l[1].toString(16)}`, logIndex: `0x${l[2].toString(16)}`, transactionHash: l[3], address: l[4], topics: l[5], data: l[6], blockHash: hashOf(l[0]) });
const upgraded = raw([DEPLOY, 0, 0, hashOf(DEPLOY), CHAIN.acl.toLowerCase() as Hex, [TOPIC.UPGRADED], "0x"]);

/** A provider that tells the truth about `list`, up to `head`. */
const source = (name: string, list: SlimLog[], head: number, contracts: string[], o: Partial<Rpc> = {}): Source => {
  const rpc: Rpc = {
    chainId: async () => 97,
    blockNumber: async () => BigInt(head),
    getBlockHeader: async (b) => ({ number: b, hash: hashOf(Number(b)), timestamp: b }),
    call: async () => "0x",
    getCode: async (a, b) => (b !== "latest" && Number(b) < DEPLOY ? "0x" : contracts.map(A).includes(a) || a.toLowerCase() === CHAIN.acl.toLowerCase() ? "0x6001" : "0x"),
    getLogs: async (f, from, to) =>
      [upgraded, ...list.map(raw)].filter((l) => {
        const b = BigInt(l.blockNumber);
        return b >= from && b <= to && (!f.address || [f.address].flat().some((a) => a.toLowerCase() === l.address)) && f.topics.every((t, i) => t === null || [t].flat().some((x) => x.toLowerCase() === l.topics[i]?.toLowerCase()));
      }),
    // one call that tells which of many addresses are contracts (src/verify/HasCode.sol)
    run: async (code) => `0x01${(code.slice(HAS_CODE.length + 128).match(/.{64}/g) ?? []).map((w) => (contracts.map(A).includes(`0x${w.slice(24)}`) ? "01" : "00")).join("")}` as Hex,
    ...o,
  };
  return { name, rpc, window: 1_000n, concurrency: 2, cache: join(dir(), name), openLogs: true };
};
const world = () => {
  const w = new World();
  w.block = DEPLOY;
  return w.transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", 2 ** 48 - 1)).tx((x) => x.delegate("holder", "bob", "T", FOREVER));
};
const tapeAt = (w: World, block: number, m: Meta = meta(["T"], ["T"])): Tape => appendSegment(null, w.events.filter((e) => e.block <= block).map(encode), { block, hash: hashOf(block), timestamp: block }, m, "RPC", dir());
const NONE = { block: 2 ** 40, logs: [] }; // no disclosures in these tests
const start = (t: Tape): Published => ({ tape: t, checked: [], disclosures: NONE });
const plan = (w: World, head: number, contracts: string[], o: Partial<Record<"thirdweb" | "publicnode" | "sentio", Partial<Rpc>>> = {}): JobSources => {
  const all = w.events.map(encode);
  const s = (name: "thirdweb" | "publicnode" | "sentio") => source(name, all, head, contracts, o[name]);
  return { builder: s("thirdweb"), acl: [s("publicnode")], tokens: s("sentio") };
};
const publish = (p: Published) => {
  const site = dir();
  writeSite(p, join(site, "data"), { labels: {} });
  return site;
};
const getOf = (site: string): Get => async (path) => (existsSync(join(site, path)) ? readFileSync(join(site, path)) : null);
/** One whole hourly run after `t`: extend, write, read back and check. */
const hour = async (t: Tape, p: JobSources) => {
  const site = publish(await extend(start(t), p));
  return checkSite(join(site, "data"), t);
};

describe("1. one transaction by a stranger stops the job for good", () => {
  it("1a. a contract that emitted one token look-alike event and gave one delegation", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.tx((x) => x.operator("evil", "nobody", "nobody2", 1).delegate("evil", "nobody3", "elsewhere", FOREVER));
    await expect(hour(tapeAt(w, SAVED), plan(w, w.block + 1, ["T", "evil"]))).resolves.toBeTruthy();
  });

  it("1b. a look-alike OperatorSet that names the encrypted limit of somebody else's operator", async () => {
    const w = world();
    // 30 wallets with a limited operator. The job compares one address in 25, so one real wallet is enough with luck.
    const holders = Array.from({ length: 30 }, (_, i) => `0xabc${i.toString(16).padStart(37, "0")}`);
    for (const [i, h] of holders.entries()) w.tx((x) => x.allow("T", h, `lim${i}`).allow("T", "op", `lim${i}`).operator("T", h, "op", 2 ** 48 - 1, `lim${i}`));
    const SAVED = w.block + 1;
    const before = tapeAt(w, SAVED);
    const scan = (t: Tape) => reportOf(reduce(t.logs.map(toEvent)), holders[0]!, t.meta, basis(t)).summary.canReadOnlyAppValues;
    expect(scan(before)).toBe(0);
    w.block = SAVED;
    w.tx((x) => holders.forEach((_, i) => x.operator("evil", "stranger", "stranger2", 1, `lim${i}`)));
    const next = await extend(start(before), plan(w, w.block + 1, ["T", "evil"]));
    expect.soft(scan(next.tape)).toBe(0); // the holder's report changed because of a stranger's event
    const site = publish(next);
    expect(checkSite(join(site, "data"), before).compared).toBeGreaterThan(0);
  });

  // The answers of the three providers to these two contracts were read live, see the report.
  const answers: [string, (gas: number, text: string) => Rpc["call"], [number, string], [number, string]][] = [
    ["symbol() returns text that depends on gasleft()", (gas) => async () => encodeAbiParameters(parseAbiParameters("string"), [String(gas)]), [9_946_876, ""], [49_946_876, ""]],
    ["symbol() ends with an empty stack", (_, text) => async () => Promise.reject(new Error(text)), [0, "stack underflow (0 <=> 1)"], [0, "EVM error: StackUnderflow"]],
    ["symbol() jumps to a wrong place", (_, text) => async () => Promise.reject(new Error(text)), [0, "invalid jump destination"], [0, "EVM error: InvalidJump"]],
  ];
  it.each(answers)("1c. a contract whose %s", async (_, call, sentio, publicnode) => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.tx((x) => x.operator("evil", "nobody", "nobody2", 1));
    const head = w.block + 1;
    const all = w.events.map(encode);
    const [s, p] = [source("sentio", all, head, ["T", "evil"], { call: call(...sentio) }), source("publicnode", all, head, ["T", "evil"], { call: call(...publicnode) })];
    // what jobSources() uses as long as thirdweb has no free requests left
    await expect(extend(start(tapeAt(w, SAVED)), { builder: s, acl: [p], tokens: p })).resolves.toMatchObject({ tape: { manifest: { pinned: { block: head } } } });
  });
});

describe("2. one lying provider", () => {
  it("2a. the collector alone decides the time of the last block, and with it which permissions have expired", async () => {
    const w = world();
    const SAVED = w.block + 1;
    const head = SAVED + 5;
    const honest = plan(w, head, ["T"]);
    const liar = plan(w, head, ["T"], { thirdweb: { getBlockHeader: async (b) => ({ number: b, hash: hashOf(Number(b)), timestamp: 2n ** 64n }) } });
    const says = (t: Tape) => reportOf(reduce(t.logs.map(toEvent)), A("holder"), t.meta, basis(t)).summary.needReview;
    expect(says((await extend(start(tapeAt(w, SAVED)), honest)).tape)).toBe(2);
    const r = await extend(start(tapeAt(w, SAVED)), liar).then((p) => says(p.tape), () => "nothing published");
    expect(r).toBe("nothing published");
  });

  it("2b. a collector that stands still is taken for a quiet hour: no error, no other provider, no new event", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED + 7_000; // most of an hour
    w.tx((x) => x.operator("T", "holder", "op2", 2 ** 48 - 1));
    const head = w.block + 1;
    const stuck = plan(w, head, ["T"], { thirdweb: { blockNumber: async () => BigInt(SAVED - 1) } });
    const { builder, acl } = plan(w, head, ["T"]);
    const second: JobSources = { builder: { ...builder, name: "sentio" }, acl, tokens: acl[0]! };
    const r = await extendWith(start(tapeAt(w, SAVED)), [stuck, second]).then((p) => p.tape.manifest.pinned.block, () => "an error");
    expect(["an error", head]).toContain(r);
  });

  it("2c. a confirming provider that is a few blocks behind counts as a contradiction, and nobody else is asked", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED + 1;
    w.transfer("T", "payer", "holder", "a2");
    const head = w.block;
    const p = plan(w, head, ["T"]);
    const behind = source("publicnode", w.events.filter((e) => e.block < head).map(encode), head - 1, ["T"]);
    // the job has another provider for these events: the second one in jobSources().acl
    await expect(extend(start(tapeAt(w, SAVED)), { ...p, acl: [behind, p.tokens] })).resolves.toMatchObject({ checked: [{ acl: "sentio" }] });
  });

  it("2d. each of the three providers can be missing", () => {
    const uses = jobSources(dir()).map((p) => ({ needs: new Set([p.builder.name, p.tokens.name]), acl: p.acl.map((s) => s.name) }));
    const works = (...gone: string[]) => uses.some((u) => gone.every((x) => !u.needs.has(x)) && u.acl.some((a) => !gone.includes(a)));
    const all = ["thirdweb", "publicnode", "sentio", "onfinality"];
    expect(all.filter((x) => !works(x))).toEqual([]);
    // On GitHub thirdweb often has no free requests left. One more can be missing then, but somebody has to collect (P7-A).
    expect(all.filter((x) => !works("thirdweb", x))).toEqual(["sentio"]);
    // Whoever collects is never one of those who confirm.
    for (const p of jobSources(dir())) expect([...p.acl, p.tokens].map((s) => s.name)).not.toContain(p.builder.name);
  });

  it("2f. --to cannot publish blocks that are not final", async () => {
    const w = world();
    const SAVED = w.block + 1;
    const r = await extend(start(tapeAt(w, SAVED)), plan(w, SAVED + 2, ["T"]), SAVED + 50).then((p) => p.tape.manifest.pinned.block, () => "refused");
    expect(["refused", SAVED + 2]).toContain(r);
  });

  afterEach(() => vi.useRealTimers());
  it("2e. a provider that accepts questions and never answers is given up before GitHub stops the run after 30 minutes", async () => {
    vi.useFakeTimers();
    const real = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = ((_: unknown, init?: RequestInit) => {
      asked++;
      return new Promise((_ok, no) => init?.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
    }) as typeof fetch;
    try {
      const t0 = Date.now();
      let ended = 0;
      const job = downloadWindows(makeRpc("http://127.0.0.1:9", undefined, JOB_RPC), TOKEN_STREAM, CHAIN.aclDeployBlock, CHAIN.aclDeployBlock + 5n, { dir: dir(), window: 1_000n, guard: false, retries: 8 }).catch(() => void (ended = Date.now()));
      while (!ended && Date.now() - t0 < 120 * 60_000) await vi.advanceTimersByTimeAsync(10_000);
      await job;
      expect(asked).toBeGreaterThan(0);
      expect(Math.round((ended - t0) / 60_000)).toBeLessThan(30);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("3. a bad published copy, with all hashes made to fit", () => {
  const setup = async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED + 1;
    w.transfer("T", "holder", "shop", "a2").tx((x) => x.operator("T", "holder", "op2", 2 ** 48 - 1));
    const MIDDLE = w.block + 1;
    const committed = tapeAt(w, SAVED);
    const site = publish(await extend(start(committed), plan(w, MIDDLE, ["T"])));
    const good = (await published(getOf(site), dir()))!;
    return { w, SAVED, MIDDLE, committed, good };
  };
  const forge = (p: Published, logs: SlimLog[], m: Meta = p.tape.meta): Published => ({ ...p, tape: { ...p.tape, logs, meta: m, manifest: { ...p.tape.manifest, events: logs.length, sha256: hashLogs(logs) } } });
  const nextHour = async (committed: Tape, bad: Published, w: World, head: number) => extend(startFrom(committed, bad, NONE, []), plan(w, head, ["T"]));

  it("3a. it cannot remove an event", async () => {
    const { w, MIDDLE, committed, good } = await setup();
    const bad = forge(good, good.tape.logs.filter((l) => toEvent(l).kind !== "operator" || l[0] <= committed.manifest.pinned.block));
    const r = await nextHour(committed, bad, w, MIDDLE + 1).then((p) => p.tape.logs.length, () => "refused");
    expect(["refused", w.events.length]).toContain(r);
  });
  it("3b. it cannot add an event", async () => {
    const { w, SAVED, MIDDLE, committed, good } = await setup();
    const fake = encode({ block: SAVED + 1, tx: 0, log: 0, hash: hashOf(1), kind: "operator", token: A("T"), layout: 1, holder: A("holder"), operator: A("invented"), until: 2 ** 48 - 1, limit: null });
    const bad = forge(good, [...good.tape.logs.filter((l) => l[0] <= SAVED), fake, ...good.tape.logs.filter((l) => l[0] > SAVED)]);
    const r = await nextHour(committed, bad, w, MIDDLE + 1).then((p) => p.tape.logs.length, () => "refused");
    expect(["refused", w.events.length]).toContain(r);
  });
  it("3c. it cannot say that blocks were confirmed which nobody confirmed", async () => {
    const { w, SAVED, MIDDLE, committed, good } = await setup();
    const bad: Published = { ...good, checked: [{ from: 0, to: MIDDLE, events: 1, acl: "publicnode", tokens: "sentio" }] };
    const r = await nextHour(committed, bad, w, MIDDLE + 1).then((p) => Math.min(...p.checked.map((c) => c.from)), () => "refused");
    expect(["refused", SAVED + 1]).toContain(r);
  });
  it("3d. it cannot rename a token that the repository knows", async () => {
    const { w, MIDDLE, committed, good } = await setup();
    const bad = forge(good, good.tape.logs, { contracts: [], tokens: { [A("T")]: { symbol: "cUSDT", decimals: 0 } } });
    const r = await nextHour(committed, bad, w, MIDDLE + 1).then((p) => p.tape.meta, () => "refused");
    expect(["refused", committed.meta]).toContainEqual(r);
  });
  it("3e. it cannot stop the list of disclosures from growing", async () => {
    const { w, committed, good, SAVED, MIDDLE } = await setup();
    const c = CHAIN.disclosureContracts[0]!.toLowerCase() as Hex;
    const closed: SlimLog = [MIDDLE + 1, 0, 0, hashOf(MIDDLE + 1), c, [TOPIC.CANCELLED], "0x"];
    const p = plan(w, MIDDLE + 2, ["T"]);
    for (const s of [p.builder, ...p.acl, p.tokens]) {
      const { getLogs } = s.rpc;
      s.rpc.getLogs = async (f, a, b) => [...(await getLogs(f, a, b)), ...(BigInt(closed[0]) >= a && BigInt(closed[0]) <= b && [f.address ?? []].flat().map((x) => x.toLowerCase()).includes(c) ? [raw(closed)] : [])];
    }
    const bad: Published = { ...good, disclosures: { block: 9e15, logs: [] } };
    const r = await (async () => extend(startFrom(committed, bad, { block: SAVED, logs: [] }, []), p))().then((x) => x.disclosures.logs.length, () => "refused");
    expect(["refused", 1]).toContain(r);
  });
});

describe("4. what the hourly job never looks at again", () => {
  it("4a. a contract that gave access in one hour and emitted its first token event in a later one is listed as a token", async () => {
    const w = world();
    w.tx((x) => x.allow("U", "U", "supply")); // its constructor: an encrypted total supply
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.transfer("U", "0", "holder", "mint");
    const next = await extend(start(tapeAt(w, SAVED, meta(["T", "U"], ["T"]))), plan(w, w.block + 1, ["T", "U"]));
    expect(Object.keys(next.tape.meta.tokens)).toContain(A("U"));
  });

  it("4a'. the page sees an operator that the holder sets on this contract after the saved history", async () => {
    const w = world();
    w.tx((x) => x.allow("U", "U", "supply"));
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.transfer("U", "0", "holder", "mint");
    const head = w.block + 1;
    const next = await extend(start(tapeAt(w, SAVED, meta(["T", "U"], ["T"]))), plan(w, head, ["T", "U"]));
    const get = getOf(publish(next));
    const json: GetJson = async (path) => {
      const b = await get(`data/${path}`);
      return b && JSON.parse((path.endsWith(".gz") ? gunzipSync(b) : b).toString("utf8"));
    };
    const saved = await loadSaved(A("holder"), json);
    w.block = head;
    w.tx((x) => x.operator("U", "holder", "thief", 2 ** 48 - 1));
    const s = source("publicnode", w.events.map(encode), w.block + 1, ["T", "U"]);
    const { getLogs } = s.rpc;
    s.rpc.getLogs = async (f, a, b) => (f.address ? getLogs(f, a, b) : Promise.reject(new Error("please name an address")));
    const provider = { name: "publicnode", rpc: s.rpc, window: 10_000, contracts: 10, lanes: 2 } as Provider;
    const fresh = await loadFresh(saved, provider, () => (w.block + 1) * 1000);
    expect(fresh.block).toBe(w.block + 1); // "every event up to this block was read"
    expect(result(saved, fresh).map.canMove.map((m) => m.account.toLowerCase())).toContain(A("thief"));
  });

  it("4b. an event that Sentio left out while thirdweb was used up stops the job as soon as somebody shows it, and the repository repairs the history", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED + 1;
    w.tx((x) => x.operator("U", "holder", "thief", 2 ** 48 - 1)); // the documented gap: the first event ever of U
    const MIDDLE = w.block + 1;
    const contracts = ["T", "U"];
    const all = w.events.map(encode);
    const publicnode = { ...source("publicnode", all, MIDDLE, contracts), openLogs: false };
    const sentio = source("sentio", all.filter((l) => l[4] !== A("U")), MIDDLE, contracts);
    const committed = tapeAt(w, SAVED);
    const one = await extend(start(committed), { builder: sentio, acl: [publicnode], tokens: publicnode });
    const site = (await published(getOf(publish(one)), dir()))!;
    // the next hour: every provider is honest and works
    w.block = MIDDLE + 1;
    w.transfer("T", "payer", "holder", "a3");
    await expect(extend(startFrom(committed, site, NONE, []), plan(w, w.block + 1, contracts))).rejects.toThrow(/the published history differs from the chain .* in 1 events.*tape update/);
    const has = (t: Tape) => t.logs.some((l) => l[4] === A("U"));
    // the repair: somebody runs `tape update` and pushes the complete history
    const repaired = tapeAt(w, w.block + 1, meta(contracts, contracts));
    expect(has(repaired)).toBe(true);
    const r = (() => {
      try {
        return has(startFrom(repaired, { ...site, disclosures: NONE }, NONE, []).tape);
      } catch (e) {
        return (e as Error).message;
      }
    })();
    expect(r).toBe(true);
  });
});

describe("5. what cheap look-alike events cost the job", () => {
  const a = (i: number, p = ""): Hex => `0x${p}${i.toString(16).padStart(40 - p.length, "0")}`;
  const at = (i: number) => ({ block: 1_000 + Math.floor(i / 500), tx: 0, log: i % 500, hash: hashOf(1_000 + Math.floor(i / 500)) });
  const T = a(1, "ee");
  const asOf = { chainId: 97, block: 1e9, blockHash: hashOf(1), timestamp: 1, tapeSha256: "a", metaSha256: "b", events: 0 };
  const files = (ev: Ev[]) => {
    const logs = ev.map(encode);
    return new Map(siteFiles(indexHistory(reduce(ev), logs, ev, { contracts: [T], tokens: { [T]: { symbol: "", decimals: null } } }), asOf, {}));
  };
  const operator = (i: number, holder: Hex, who: Hex): Ev => ({ ...at(i), kind: "operator", token: T, layout: 1, holder, operator: who, until: 1, limit: null });

  it("5a. four times as many ObserverSet events take about four times as long, not sixteen", () => {
    const time = (k: number) => {
      const ev: Ev[] = Array.from({ length: k }, (_, i) => ({ ...at(i), kind: "observer", token: T, account: a(i, "aa"), previous: a(0), current: a(7) }));
      const t = performance.now();
      reduce(ev);
      return performance.now() - t;
    };
    time(2_000);
    const best = (k: number) => Math.min(time(k), time(k), time(k));
    const [small, large] = [best(5_000), best(20_000)];
    expect(large / small).toBeLessThan(8);
  });
  it("5b. 9,000 events of a stranger do not take away the page of a treasury with 1,100 events", () => {
    const [victim, hub] = [a(5, "bb"), a(9, "dd")];
    const ev: Ev[] = [];
    for (let i = 0; i < 1_100; i++) ev.push(operator(ev.length, victim, a(i, "cc")));
    expect((files(ev).get(bucketOf(victim)) as Bucket).holders[victim]).toBe(1_100);
    for (let i = 0; i < 1_000; i++) ev.push(operator(ev.length, hub, a(i, "cc")));
    for (let i = 0; i < 8_000; i++) ev.push({ ...at(ev.length), kind: "transfer", token: T, layout: 1, from: hub, to: a(i, "f"), amount: hashOf(i + 1) });
    expect((files(ev).get(bucketOf(victim)) as Bucket).holders[victim]).toBe(1_100);
  });
  it("5c. addresses with one event each get no file of their own", () => {
    const ev = Array.from({ length: 5_000 }, (_, i) => operator(i, a(i, "abc"), a(7)));
    const all = files(ev);
    expect([...all.keys()].filter((p) => p.startsWith("holders/"))).toHaveLength(0);
    expect([...all.keys()].filter((p) => p.startsWith("b/abc"))).toHaveLength(2); // 5,000 events in parts of 3,000
  });
  it("5c'. the page finds an address whose events are in a further part", async () => {
    const ev = Array.from({ length: 5_000 }, (_, i) => operator(i, a(i, "abc"), a(7)));
    const all: Map<string, unknown> = new Map<string, unknown>(files(ev)).set("index.json", { asOf });
    const bucket = all.get(bucketOf(a(0, "abc"))) as Bucket;
    expect(Object.keys(bucket.part!)).toHaveLength(2_000);
    for (const i of [0, 2_999, 3_000, 4_999]) expect((await loadSaved(a(i, "abc"), async (p) => all.get(p) ?? null)).file?.logs, String(i)).toHaveLength(1);
    // the part of another hour is noticed, and one that is missing as well
    const part = [...all.keys()].find((p) => p.startsWith("b/abc-"))!;
    const change = (v: unknown) => loadSaved(a(4_999, "abc"), async (p) => (p === part ? v : (all.get(p) ?? null)));
    await expect(change({ ...(all.get(part) as Bucket), block: 5 })).rejects.toThrow(/being updated/);
    await expect(change(null)).rejects.toThrow(/being updated/);
  });
  it("5d. the number of questions to a provider does not grow with every address that a stranger writes into an event", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.tx((x) => { for (let i = 0; i < 3_000; i++) x.operator("evil", "nobody", a(i, "cc"), 1); });
    let asked = 0;
    const p = plan(w, w.block + 1, ["T", "evil"]);
    const { getCode } = p.tokens.rpc;
    p.tokens.rpc.getCode = (x, b) => (asked++, getCode(x, b));
    await extend(start(tapeAt(w, SAVED)), p);
    expect(asked).toBeLessThan(1_000);
  });
});

describe("5. (continued) what one event can weigh", () => {
  it("5e. a look-alike event with 1 MB of data takes little space on the site", async () => {
    const w = world();
    const SAVED = w.block + 1;
    const data = `0x${Buffer.concat(Array.from({ length: 32_768 }, (_, i) => createHash("sha256").update(String(i)).digest())).toString("hex")}00` as Hex; // 1 MB and one byte
    const big: SlimLog = [SAVED + 1, 0, 0, hashOf(SAVED + 1), A("evil"), [TOPIC.OBSERVER_SET], data];
    const p = plan(w, SAVED + 2, ["T", "evil"]);
    for (const s of [p.builder, p.tokens]) {
      const { getLogs } = s.rpc;
      s.rpc.getLogs = async (f, a, b) => [...(await getLogs(f, a, b)), ...(!f.address && BigInt(big[0]) >= a && BigInt(big[0]) <= b ? [raw(big)] : [])];
    }
    const next = await extend(start(tapeAt(w, SAVED)), p);
    const bytes = (x: Published) => sizeOf(publish(x)).bytes;
    expect(bytes(next) - bytes(start(tapeAt(w, SAVED)))).toBeLessThan(100_000);
  });
});

describe("6. the workflow", () => {
  const yml = readFileSync(".github/workflows/site.yml", "utf8");
  it("6a. every run that can deploy also runs the tests", () => {
    const step = /- (if: .*\n\s+)?run: npm run lint && npm test/.exec(yml);
    expect(step).not.toBeNull();
    expect(step![1]?.trim() ?? "always").toBe("always");
  });
});

describe("7. the search for keys, as the workflow runs it: without an .env", () => {
  const token = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
  it.each([
    ["a websocket URL", `wss://bsc-testnet.infura.io/ws/v3/${token}`],
    ["a key in the login", `https://user:${token}@node.example.io`],
    ["a key in the host name", `https://${token}.bsc-testnet.example.io`],
    ["a short key", `https://bsc-testnet.example.io/v1/${token.slice(0, 20)}`],
  ])("finds %s", async (_, url) => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const d = dir();
    mkdirSync(d);
    writeFileSync(join(d, "a.js"), `const u="${url}";`);
    expect(checkBuild(d, {}, []).leaks).toHaveLength(1);
  });
});

describe("the pace of the job", () => {
  // On a simulated clock: with the real one, a busy computer changes the times (GitHub's machines, 23 Dec).
  beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_000_000 }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** When each question left, in milliseconds after the first one. */
  const times = async (ask: () => Promise<unknown>[]) => {
    const at: number[] = [];
    vi.stubGlobal("fetch", async (_: unknown, i: RequestInit) => {
      at.push(Date.now());
      const q = JSON.parse(String(i.body)) as { id: number; method: string } | { id: number; method: string }[];
      const say = [q].flat().map((x) => ({ jsonrpc: "2.0", id: x.id, result: x.method === "eth_getLogs" ? [] : "0x" }));
      return new Response(JSON.stringify(Array.isArray(q) ? say : say[0]), { headers: { "content-type": "application/json" } });
    });
    const all = Promise.all(ask());
    await vi.advanceTimersByTimeAsync(5_000);
    await all;
    return at.map((t) => t - at[0]!);
  };
  it("starts at most so many log questions a second, however many are asked at once", async () => {
    const rpc = makeRpc("http://rpc.invalid", undefined, { logsPerSecond: 50 });
    const at = await times(() => Array.from({ length: 11 }, () => rpc.getLogs({ topics: [[hashOf(1)]] }, 1n, 2n)));
    expect(at).toEqual(Array.from({ length: 11 }, (_, i) => i * 20));
  });
  it("counts every kind of question for a provider that does (OnFinality, one a second)", async () => {
    const rpc = makeRpc("http://rpc.invalid", undefined, { perSecond: 20 });
    const at = await times(() => [rpc.getLogs({ topics: [[hashOf(1)]] }, 1n, 2n), rpc.run!("0x60", "latest"), rpc.getCode(hashOf(1), "latest"), rpc.call(hashOf(1), "0x", "latest"), rpc.getLogs({ topics: [] }, 1n, 2n)]);
    // 50 ms apart. The second and third go through viem's batches, which wait 1 ms for others before they leave.
    expect(at).toEqual([0, 51, 101, 150, 200]);
  });
});
