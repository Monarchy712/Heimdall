import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { low, toEvent, type Addr, type Ev } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { scanReport } from "../core/report.js";
import { delegationsOf, holderFile, holdersIn, indexHistory, mergeLogs, type HolderFile } from "../core/slice.js";
import type { Shard, Shared, SiteIndex, Tokens, Checked } from "../core/site.js";
import { appendSegment, builders, hashLogs, readTape, writeTape, type Tape } from "../core/tape.js";
import { compareLists, type Mismatch } from "../core/verify.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import { readLabels, type Labels } from "../lib/labels.js";
import { errorMessage, log } from "../lib/log.js";
import { addressesIn, readMeta } from "../lib/meta.js";
import type { Source } from "../lib/sources.js";
import { ACL_STREAM, downloadWindows, readWindows, TOKEN_STREAM, type SlimLog, type Stream } from "../lib/windows.js";
import { basis } from "./scan.js";
import { downloadEvents } from "./tape.js";

/**
 * The data job of the web app (P5-B). It extends the last published history, checks the new events with other providers,
 * and writes one small file per holder. Whatever does not add up is an error, and then nothing is published.
 */
export class SiteError extends Error {}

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
  return { tape: readTape(dir), checked: index.checked, disclosures: JSON.parse((await must("data/disclosures.json")).toString("utf8")) as Shared };
}

/** No event of `old` may be missing or changed in `now`, and none may be added before its last block. */
export function requireContains(now: Tape, old: Tape, what: string): void {
  const [a, b] = [now.manifest, old.manifest];
  if (a.pinned.block < b.pinned.block) throw new SiteError(`the new history ends at block ${a.pinned.block}, before ${what}, which ends at ${b.pinned.block}`);
  const upTo = now.logs.findIndex((l) => l[0] > b.pinned.block);
  const same = upTo < 0 ? now.logs : now.logs.slice(0, upTo);
  if (same.length !== b.events || hashLogs(same) !== b.sha256) throw new SiteError(`up to block ${b.pinned.block} the new history has ${same.length} events and ${what} has ${b.events}, or an event changed. Events never disappear, so nothing is published`);
}

/** Start from whichever history reaches further, if one contains the other. */
export function startFrom(committed: Tape, site: Published | null): Published {
  const none: Shared = { block: Math.min(...disclosureContracts().map((c) => c.block)) - 1, logs: [] };
  if (!site) return { tape: committed, checked: [], disclosures: none };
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
  throw new SiteError(`no provider could confirm the ${stream.name} events of blocks ${from} to ${to}, so nothing is published`);
}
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

/** The events after the last block of `start`, collected from one provider and confirmed by two others. */
export async function extend(start: Published, p: JobSources, dir: string, to?: number): Promise<Published> {
  const old = start.tape;
  const { pinned } = old.manifest;
  if ([...p.acl, p.tokens].some((s) => s.name === p.builder.name)) throw new SiteError(`${p.builder.name} cannot confirm its own events`);
  const heads = await Promise.all([p.builder, p.tokens].map(async (s) => Number(await s.rpc.blockNumber("finalized"))));
  const target = to ?? Math.min(...heads);
  const [mine, theirs] = await Promise.all([p.builder, p.tokens].map((s) => s.rpc.getBlockHeader(BigInt(pinned.block))));
  for (const [s, h] of [[p.builder, mine], [p.tokens, theirs]] as const) if (h!.hash !== pinned.hash) throw new SiteError(`${s.name} has another block ${pinned.block} than the published history`);
  const disclosures = await moreDisclosures(start.disclosures, p, target);
  if (target <= pinned.block) return { ...start, tape: writeTape(old, dir), disclosures };

  const from = pinned.block + 1;
  const [{ logs }, acl, tokens, h, h2] = await Promise.all([
    downloadEvents(p.builder, from, target),
    firstOf(p.acl, ACL_STREAM, from, target),
    recent(p.tokens, TOKEN_STREAM, from, target),
    p.builder.rpc.getBlockHeader(BigInt(target)),
    p.tokens.rpc.getBlockHeader(BigInt(target)),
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
  const tape = appendSegment(writeTape(old, dir), logs, { block: target, hash: h.hash, timestamp: Number(h.timestamp) }, meta, p.builder.name, dir);
  const last = start.checked.at(-1);
  const now: Checked = { from, to: target, events: logs.length, acl: acl.by, tokens: p.tokens.name };
  const joins = last && last.to + 1 === from && last.acl === now.acl && last.tokens === now.tokens;
  return { tape, disclosures, checked: joins ? [...start.checked.slice(0, -1), { ...now, from: last.from, events: last.events + now.events }] : [...start.checked, now] };
}

/** Tokens and apps can read a value of everyone who used them. Their files would be as big as the history. */
const MAX_EVENTS = 15_000;

export interface Written {
  holders: number;
  tooLarge: Addr[];
  bytes: number;
}
/** Everything the page loads, next to the page. `dir` is the site's `data` folder. */
export function writeSite(p: Published, dir: string, labels: Labels = readLabels(), commit: string | null = null): Written {
  rmSync(dir, { recursive: true, force: true });
  for (const d of ["holders", "names", "tape"]) mkdirSync(join(dir, d), { recursive: true });
  let bytes = 0;
  const put = (file: string, v: unknown) => {
    const text = JSON.stringify(v);
    bytes += text.length;
    writeFileSync(join(dir, file), text);
  };
  const { tape } = p;
  const events = tape.logs.map(toEvent);
  const state = reduce(events, tape.manifest.pinned.block);
  const problem = state.problems[0];
  if (problem) throw new SiteError(`the history is not possible: ${problem.event}: ${problem.detail}`);
  const x = indexHistory(state, tape.logs, events, tape.meta);
  const asOf = basis(tape);
  const { block } = asOf;
  const holders = holdersIn(x);
  const tooLarge: Addr[] = [];
  const shards = new Map<string, Shard>(Array.from({ length: 256 }, (_, i) => [i.toString(16).padStart(2, "0"), { block, holders: {} }]));
  for (const a of holders) {
    const f = holderFile(x, a, asOf, labels);
    const shard = shards.get(a.slice(2, 4))!;
    if (f.logs.length > MAX_EVENTS) {
      tooLarge.push(a);
      shard.holders[a] = -f.logs.length;
      continue;
    }
    shard.holders[a] = f.logs.length;
    put(`holders/${a}.json`, f);
  }
  for (const [name, s] of shards) put(`names/${name}.json`, s);
  put("delegations.json", { block, logs: delegationsOf(x) } satisfies Shared);
  put("disclosures.json", p.disclosures);
  put("tokens.json", { block, tokens: tape.meta.tokens } satisfies Tokens);
  writeTape(tape, join(dir, "tape"));
  const index: SiteIndex = { format: 1, asOf, builtFrom: builders(tape.manifest), checked: p.checked, holders: holders.length, commit, anchor: tape.logs.filter((l) => l[4] === low(CHAIN.acl)).slice(-5) };
  put("index.json", index);
  return { holders: holders.length, tooLarge, bytes };
}

/** Read the written site back from disk and check it, as if somebody else had made it. */
export function checkSite(dir: string, old: Tape | null, every = 25): { holders: number; compared: number } {
  const json = <T>(file: string) => JSON.parse(readFileSync(join(dir, file), "utf8")) as T;
  const tape = readTape(join(dir, "tape"));
  if (old) requireContains(tape, old, "the published history");
  const index = json<SiteIndex>("index.json");
  const shared = json<Shared>("delegations.json");
  const { block } = tape.manifest.pinned;
  if (!isDeepStrictEqual(index.asOf, basis(tape)) || shared.block !== block) throw new SiteError("the site's files are not from the same history");
  const events: Ev[] = tape.logs.map(toEvent);
  let [n, compared] = [0, 0];
  for (let i = 0; i < 256; i++) {
    const s = json<Shard>(`names/${i.toString(16).padStart(2, "0")}.json`);
    if (s.block !== block) throw new SiteError("a list of addresses is not from this history");
    for (const [a, size] of Object.entries(s.holders)) {
      n++;
      if (size < 0) continue;
      const f = json<HolderFile>(`holders/${a}.json`);
      if (f.holder !== a || f.logs.length !== size || !isDeepStrictEqual(f.asOf, index.asOf)) throw new SiteError(`the file of ${a} is not from this history`);
      if (n % every) continue;
      compared++;
      const small = scanReport(a, mergeLogs(f.logs, shared.logs).map(toEvent), f.meta, f.asOf, f.labels);
      const whole = scanReport(a, events, tape.meta, index.asOf, f.labels);
      if (small.hashes.report !== whole.hashes.report) throw new SiteError(`the file of ${a} gives another report than the whole history`);
    }
  }
  if (n !== index.holders) throw new SiteError(`${n} addresses are listed, but there should be ${index.holders}`);
  return { holders: n, compared };
}
