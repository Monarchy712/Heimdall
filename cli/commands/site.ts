import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
import { low, toEvent, type Addr, type Ev } from "../core/events.js";
import { unpack } from "../core/pack.js";
import { reduce, type State } from "../core/reducer.js";
import { reportOf, scanReport } from "../core/report.js";
import { holdersIn, indexHistory, mergeLogs, type HistoryIndex } from "../core/slice.js";
import { bothMeta, BUCKETS, bucketOf, DELEGATIONS, DISCLOSED, fromBucket, fromOwn, metaOf, ownFile, siteFiles, type Bucket, type Checked, type Cut, type OwnFile, type Shared, type SiteIndex } from "../core/site.js";
import { append, builders, hashLogs, readTape, TapeError, writeTape, type Tape } from "../core/tape.js";
import { compareLists, type Mismatch } from "../core/verify.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import { readLabels, type Labels } from "../lib/labels.js";
import { errorMessage, log } from "../lib/log.js";
import { addressesIn, readMeta } from "../lib/meta.js";
import { patient } from "../lib/patient.js";
import { pool } from "../lib/pool.js";
import type { Hex } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import { ACL_STREAM, downloadWindows, readWindows, TOKEN_STREAM, type SlimLog, type Stream } from "../lib/windows.js";
import { confirmedIn } from "./confirm.js";
import { basis } from "./scan.js";
import { downloadEvents } from "./tape.js";

/**
 * The data job of the web app (P5-B). It extends the last published history, checks the new events with other providers,
 * and writes one small file per holder. Whatever does not add up is an error, and then nothing is published.
 */
export class SiteError extends Error {}
/** Nobody contradicted anything, but somebody who is needed did not answer. Only then may other providers be asked. */
export class NoAnswer extends SiteError {}

/** One file of the published site, or null if it does not exist. Any other failure throws. */
export type Get = (path: string) => Promise<Buffer | null>;
export const getFrom = (base: string): Get => async (path) => {
  const r = await fetch(new URL(`${path}?at=${Date.now()}`, base.endsWith("/") ? base : `${base}/`), { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new SiteError(`the published site answered HTTP ${r.status} for ${path}`);
  return Buffer.from(await r.arrayBuffer());
};

export interface Published {
  tape: Tape;
  checked: Checked[];
  disclosures: Shared;
}
/** The history of the published site, checked against its own hashes. Null if nothing was ever published. */
export async function published(get: Get, dir: string): Promise<Published | null> {
  const must = async (path: string) => {
    const b = await get(path);
    if (!b) throw new SiteError(`${path} is missing from the published site`);
    return b;
  };
  const manifest = await get("data/tape/manifest.json");
  if (!manifest) return null;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), manifest);
  const m = JSON.parse(manifest.toString("utf8")) as Tape["manifest"];
  for (const file of [m.meta.file, ...m.segments.map((s) => s.file)]) {
    if (!/^[\w.-]+$/.test(file)) throw new SiteError("the published history names a file outside its folder");
    writeFileSync(join(dir, file), await must(`data/tape/${file}`));
  }
  const index = JSON.parse((await must("data/index.json")).toString("utf8")) as SiteIndex;
  // Until December 2026 this file was not compressed. The first run after that reads the old one.
  const packed = await get(`data/${DISCLOSED}`);
  const disclosures = packed ? gunzipSync(packed) : await must("data/disclosures.json");
  return { tape: readTape(dir), checked: index.checked, disclosures: JSON.parse(disclosures.toString("utf8")) as Shared };
}

/** No event of `old` may be missing or changed in `now`, and none may be added before its last block. */
export function requireContains(now: Tape, old: Pick<Tape, "manifest">, what: string): void {
  const [a, b] = [now.manifest, old.manifest];
  if (a.pinned.block < b.pinned.block) throw new SiteError(`the new history ends at block ${a.pinned.block}, before ${what}, which ends at ${b.pinned.block}`);
  const upTo = now.logs.findIndex((l) => l[0] > b.pinned.block);
  const same = upTo < 0 ? now.logs : now.logs.slice(0, upTo);
  if (same.length !== b.events || hashLogs(same) !== b.sha256) throw new SiteError(`up to block ${b.pinned.block} the new history has ${same.length} events and ${what} has ${b.events}, or an event changed. Events never disappear, so nothing is published`);
}

/** The list of disclosures in the repository. Without it, the job would read it from the contract's first block. */
export const DISCLOSURES_FILE = "data/disclosures.json";
export function savedDisclosures(path = DISCLOSURES_FILE): Shared {
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as Shared;
  return { block: Math.min(...disclosureContracts().map((c) => c.block)) - 1, logs: [] };
}
/** The list that reaches further, if it holds the other one. */
function longer(a: Shared, b: Shared): Shared {
  const [short, long] = a.block <= b.block ? [a, b] : [b, a];
  if (!isDeepStrictEqual(long.logs.filter((l) => l[0] <= short.block), short.logs)) throw new SiteError(`the published list of disclosures and the one in the repository differ up to block ${short.block}. Events never disappear, so nothing is published`);
  return long;
}

/** Start from whichever history reaches further, if one contains the other. */
export function startFrom(committed: Tape, site: Published | null, saved: Shared = savedDisclosures(), confirmed: Checked[] = confirmedIn(committed)): Published {
  if (!site) return { tape: committed, checked: confirmed, disclosures: saved };
  // What the job confirmed beyond the repository's own record. A block that both cover is listed once.
  const upTo = Math.max(0, ...confirmed.map((c) => c.to));
  const checked = [...confirmed, ...site.checked.filter((c) => c.to > upTo)];
  site = { ...site, checked, disclosures: longer(site.disclosures, saved) };
  if (site.tape.manifest.pinned.block >= committed.manifest.pinned.block) {
    requireContains(site.tape, committed, "the history in the repository");
    return site;
  }
  requireContains(committed, site.tape, "the published history");
  return { ...site, tape: committed };
}

const disclosureContracts = () => Object.entries(deployments()).filter(([k]) => k.startsWith("ScopedDisclosure")).map(([, d]) => d);

/** All windows of one stream from a provider, without the history guard: the list is compared with another one. */
async function recent(s: Source, stream: Stream, from: number, to: number): Promise<SlimLog[]> {
  await downloadWindows(s.rpc, stream, BigInt(from), BigInt(to), { dir: s.cache, window: s.window, concurrency: s.concurrency, guard: false, retries: 8 });
  return [...readWindows(s.cache, stream.name, BigInt(from), BigInt(to), s.window)];
}
/** The same from the first provider that can answer. An answer that differs is never a reason to ask another one. */
async function firstOf(list: Source[], stream: Stream, from: number, to: number): Promise<{ by: string; logs: SlimLog[] }> {
  for (const s of list) {
    try {
      return { by: s.name, logs: await recent(s, stream, from, to) };
    } catch (e) {
      log("site.noAnswer", { provider: s.name, stream: stream.name, reason: errorMessage(e).slice(0, 200) });
    }
  }
  throw new NoAnswer(`no provider could confirm the ${stream.name} events of blocks ${from} to ${to}, so nothing is published`);
}
/**
 * The token events from a provider. If it answers only for named contracts, it is asked about every token, every contract
 * that ever gave somebody access, and every contract in the list to confirm. Limit: if the collector leaves out the first
 * event ever of a contract that never gave access, nobody asks about it. No amount can be read there, but an operator on
 * it would stay hidden.
 */
async function tokenEvents(s: Source, old: SlimLog[], fresh: SlimLog[], from: number, to: number): Promise<SlimLog[]> {
  if (s.openLogs) return recent(s, TOKEN_STREAM, from, to);
  const named = new Set<Hex>();
  for (const l of [...old, ...fresh])
    if (l[4] !== low(CHAIN.acl)) named.add(l[4]);
    else {
      const e = toEvent(l);
      if (e.kind === "allow") named.add(e.caller);
    }
  const all = [...named].sort();
  const groups = Array.from({ length: Math.ceil(all.length / NAMED_PER_CALL) }, (_, i) => all.slice(i * NAMED_PER_CALL, (i + 1) * NAMED_PER_CALL));
  const parts = await pool(groups, s.concurrency, (address) => recent(s, { name: `token-${address[0]!.slice(2, 14)}-${address.length}`, filter: { address, topics: TOKEN_STREAM.filter.topics } }, from, to));
  return mergeLogs([], parts.flat());
}
/** PublicNode's limit, measured (ADR-011) */
const NAMED_PER_CALL = 10;

const DISCLOSURES = (): Stream => ({ name: "disclosure", filter: { address: disclosureContracts().map((c) => c.address), topics: [[TOPIC.OPENED, TOPIC.ADDED, TOPIC.CLOSED, TOPIC.CANCELLED]] } });
const refuse = (wrong: Mismatch[], what: string) => {
  if (wrong.length) throw new SiteError(`${wrong.length} new ${what}${wrong.length === 1 ? "" : "s"} differ between providers, so nothing is published. First: ${wrong[0]!.event}, ${wrong[0]!.rebuilt}, ${wrong[0]!.chain}`);
};

export interface JobSources {
  builder: Source;
  /** second opinions. For the ACL's events the first one that can answer, and for the events of any token */
  acl: Source[];
  tokens: Source;
}

async function moreDisclosures(old: Shared, p: JobSources, to: number): Promise<Shared> {
  if (to <= old.block) return old;
  const other = p.acl.filter((s) => s.name !== p.tokens.name);
  const [a, b] = await Promise.all([firstOf([...other, p.builder], DISCLOSURES(), old.block + 1, to), recent(p.tokens, DISCLOSURES(), old.block + 1, to)]);
  refuse(compareLists(a.logs, b, p.tokens.name), "disclosure event");
  return { block: to, logs: [...old.logs, ...a.logs] };
}

/** Extend the list in the repository. Two providers must give the same events, or it stays as it is. */
export async function updateDisclosures(from: Source[], to: number, path = DISCLOSURES_FILE): Promise<Shared> {
  const old = savedDisclosures(path);
  if (to <= old.block) return old;
  const lists: { by: string; logs: SlimLog[] }[] = [];
  for (const s of from) if (lists.length < 2) await firstOf([s], DISCLOSURES(), old.block + 1, to).then((l) => lists.push(l), () => {});
  const [a, b] = lists;
  if (!a || !b) throw new SiteError(`fewer than two providers gave the disclosure events of blocks ${old.block + 1} to ${to}, so the saved list stays as it is`);
  refuse(compareLists(a.logs, b.logs, b.by), "disclosure event");
  const now = { block: to, logs: [...old.logs, ...a.logs] };
  writeFileSync(path, `${JSON.stringify(now)}\n`);
  return now;
}

/** The events after the last block of `start`, collected from one provider and confirmed by two others. */
export async function extend(start: Published, p: JobSources, to?: number): Promise<Published> {
  const old = start.tape;
  const { pinned } = old.manifest;
  if ([...p.acl, p.tokens].some((s) => s.name === p.builder.name)) throw new SiteError(`${p.builder.name} cannot confirm its own events`);
  const ask = <T>(f: () => Promise<T>) => patient(f, { waitMs: 2_000 });
  const heads = await Promise.all([p.builder, p.tokens].map(async (s) => Number(await ask(() => s.rpc.blockNumber("finalized")))));
  const target = to ?? Math.min(...heads);
  const [mine, theirs] = await Promise.all([p.builder, p.tokens].map((s) => ask(() => s.rpc.getBlockHeader(BigInt(pinned.block)))));
  for (const [s, h] of [[p.builder, mine], [p.tokens, theirs]] as const) if (h!.hash !== pinned.hash) throw new SiteError(`${s.name} has another block ${pinned.block} than the published history`);
  const disclosures = await moreDisclosures(start.disclosures, p, target);
  if (target <= pinned.block) return { ...start, disclosures };

  const from = pinned.block + 1;
  const built = downloadEvents(p.builder, from, target);
  const [{ logs }, acl, tokens, h, h2] = await Promise.all([
    built,
    firstOf(p.acl, ACL_STREAM, from, target),
    p.tokens.openLogs ? tokenEvents(p.tokens, [], [], from, target) : built.then((b) => tokenEvents(p.tokens, old.logs, b.logs, from, target)),
    ask(() => p.builder.rpc.getBlockHeader(BigInt(target))),
    ask(() => p.tokens.rpc.getBlockHeader(BigInt(target))),
  ]);
  if (h.hash !== h2.hash) throw new SiteError(`${p.builder.name} and ${p.tokens.name} have different blocks ${target}`);
  const isAcl = (l: SlimLog) => l[4] === low(CHAIN.acl);
  refuse([...compareLists(logs.filter(isAcl), acl.logs, acl.by), ...compareLists(logs.filter((l) => !isAcl(l)), tokens, p.tokens.name)], "event");
  log("site.confirmed", { from, to: target, events: logs.length, acl: acl.by, tokens: p.tokens.name });

  const seen = new Set<string>(addressesIn(old.logs).all);
  const unknown = addressesIn(logs).all.filter((a) => !seen.has(a));
  const [fresh, again] = await Promise.all([p.builder, p.tokens].map((s) => readMeta(s.rpc, logs, BigInt(target), unknown, { concurrency: s.concurrency })));
  if (!isDeepStrictEqual(fresh, again)) throw new SiteError(`${p.builder.name} and ${p.tokens.name} disagree about which new addresses are contracts, or about a token's name`);
  const meta = { contracts: [...new Set([...old.meta.contracts, ...fresh!.contracts])].sort(), tokens: Object.fromEntries(Object.entries({ ...fresh!.tokens, ...old.meta.tokens }).sort(([a], [b]) => (a < b ? -1 : 1))) };
  const tape = append(old, logs, { block: target, hash: h.hash, timestamp: Number(h.timestamp) }, meta, p.builder.name);
  const last = start.checked.at(-1);
  const now: Checked = { from, to: target, events: logs.length, acl: acl.by, tokens: p.tokens.name };
  const joins = last && last.to + 1 === from && last.acl === now.acl && last.tokens === now.tokens;
  return { tape, disclosures, checked: joins ? [...start.checked.slice(0, -1), { ...now, from: last.from, events: last.events + now.events }] : [...start.checked, now] };
}

/** The first set of providers that can do the whole job. A contradiction is final: nobody else is asked then. */
export async function extendWith(start: Published, plans: JobSources[], to?: number): Promise<Published> {
  for (const [i, p] of plans.entries()) {
    try {
      return await extend(start, p, to);
    } catch (e) {
      if (i === plans.length - 1 || e instanceof TapeError || (e instanceof SiteError && !(e instanceof NoAnswer))) throw e;
      log("site.nextPlan", { without: p.builder.name, next: plans[i + 1]!.builder.name, reason: errorMessage(e).slice(0, 200) });
    }
  }
  throw new SiteError("no providers");
}

/** Every event, decoded when it is asked for: all of them at once would need more memory than the events themselves. */
function* decoded(logs: SlimLog[]): Generator<Ev> {
  for (const l of logs) yield toEvent(l);
}
/** The state of the whole history, and where to find each holder's part. */
export function whole(tape: Tape): HistoryIndex {
  const state = reduce(decoded(tape.logs), tape.manifest.pinned.block);
  const problem = state.problems[0];
  if (problem) throw new SiteError(`the history is not possible: ${problem.event}: ${problem.detail}`);
  return indexHistory(state, tape.logs, decoded(tape.logs), tape.meta);
}

export interface Written {
  holders: number;
  tooLarge: Addr[];
}
export function sizeOf(dir: string): { files: number; bytes: number } {
  const all = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  return { files: all.length, bytes: all.reduce((n, f) => n + statSync(join(f.parentPath, f.name)).size, 0) };
}
/** Everything the page loads, next to the page. `dir` is the site's `data` folder. `tapeFrom`: a folder with full segments. */
export function writeSite(p: Published, dir: string, o: { labels?: Labels; commit?: string | null; tapeFrom?: string; x?: HistoryIndex } = {}): Written {
  const { labels = readLabels(), commit = null, x = whole(p.tape) } = o;
  rmSync(dir, { recursive: true, force: true });
  for (const d of ["b", "holders", "tape"]) mkdirSync(join(dir, d), { recursive: true });
  const { tape } = p;
  const asOf = basis(tape);
  const put = (file: string, v: unknown) => {
    const text = JSON.stringify(v);
    writeFileSync(join(dir, file), file.endsWith(".gz") ? gzipSync(text, { level: 9 }) : text);
  };
  const tooLarge: Addr[] = [];
  for (const [path, v] of siteFiles(x, asOf, labels)) {
    if ("holders" in v) for (const [a, n] of Object.entries(v.holders)) if (n < 0 && !v.idle.includes(a as Addr) && !tape.meta.tokens[a as Addr]) tooLarge.push(a as Addr);
    put(path, v);
  }
  put(DISCLOSED, p.disclosures);
  writeTape(tape, join(dir, "tape"), o.tapeFrom);
  const holders = holdersIn(x).length;
  put("index.json", { format: 2, asOf, builtFrom: builders(tape.manifest), checked: p.checked, holders, commit, anchor: tape.logs.filter((l) => l[4] === low(CHAIN.acl)).slice(-5) } satisfies SiteIndex);
  return { holders, tooLarge: tooLarge.sort() };
}

/** At most this many reports are compared with the whole history in one run. */
const COMPARE = 400;
/** Read the written site back from disk and check it, as if somebody else had made it. */
export function checkSite(dir: string, old: Pick<Tape, "manifest"> | null, every = 25): { holders: number; compared: number } {
  const json = <T>(file: string) => {
    const b = readFileSync(join(dir, file));
    return JSON.parse((file.endsWith(".gz") ? gunzipSync(b) : b).toString("utf8")) as T;
  };
  const tape = readTape(join(dir, "tape"));
  if (old) requireContains(tape, old, "the published history");
  const index = json<SiteIndex>("index.json");
  const shared = json<Cut>(DELEGATIONS);
  const { block } = tape.manifest.pinned;
  if (!isDeepStrictEqual(index.asOf, basis(tape)) || shared.block !== block) throw new SiteError("the site's files are not from the same history");
  const delegations = unpack(shared.events);
  const sharedMeta = metaOf(shared);
  const state: State = reduce(decoded(tape.logs), block);
  const step = every === 1 ? 1 : Math.max(every, Math.ceil(index.holders / COMPARE));
  let [n, compared] = [0, 0];
  for (let i = 0; i < BUCKETS; i++) {
    const path = bucketOf(`0x${i.toString(16).padStart(3, "0")}`);
    const b = json<Bucket>(path);
    if (b.block !== block) throw new SiteError(`${path} is not from this history`);
    const logs = unpack(b.events);
    const meta = metaOf(b);
    for (const [name, size] of Object.entries(b.holders)) {
      const a = name as Addr;
      n++;
      if (size < 0) continue;
      const own = b.rows[a] ? null : json<OwnFile>(ownFile(a));
      const f = own ? fromOwn(own, index.asOf) : fromBucket(b, a, index.asOf, logs, meta)!;
      if (f.holder !== a || f.logs.length !== size || (own && own.block !== block)) throw new SiteError(`the file of ${a} is not from this history`);
      if (n % step) continue;
      compared++;
      const labels = { ...shared.labels, ...f.labels };
      const small = scanReport(a, mergeLogs(f.logs, delegations).map(toEvent), bothMeta(f.meta, sharedMeta), index.asOf, labels);
      const all = reportOf(state, a, tape.meta, index.asOf, labels);
      if (small.hashes.report !== all.hashes.report) throw new SiteError(`the file of ${a} gives another report than the whole history`);
    }
  }
  if (n !== index.holders) throw new SiteError(`${n} addresses are listed, but there should be ${index.holders}`);
  return { holders: n, compared };
}
