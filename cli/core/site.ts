import { delegationsOf, holderRows, holdersIn, type HistoryIndex, type HolderFile } from "./slice.js";
import { addressesOf, pack, unpack, type Packed } from "./pack.js";
import type { Addr } from "./events.js";
import type { Basis } from "./report.js";
import type { Meta } from "./tape.js";
import type { Labels } from "../lib/labels.js";
import type { SlimLog } from "../lib/slim.js";

/**
 * The files of the published site's `data` folder. The data job writes them and the page reads them. All but `index.json`
 * are gzipped by the job and unpacked in the page, because GitHub counts the size on its disk (P6-A1).
 */

/** A range of blocks whose events two other providers confirmed before they were published. */
export interface Checked {
  from: number;
  to: number;
  events: number;
  acl: string;
  tokens: string;
}
/** data/index.json */
export interface SiteIndex {
  format: 2;
  asOf: Basis;
  /** every provider that supplied a part of the history: none of them may confirm it (ADR-012) */
  builtFrom: string[];
  checked: Checked[];
  holders: number;
  /** the git commit that built the site */
  commit: string | null;
  /** the last events of the access list. A provider that does not return them cannot be trusted with newer ones */
  anchor: SlimLog[];
}
/** Some events, with what is known about the addresses in them. */
export interface Cut {
  block: number;
  /** addresses that are contracts, and tokens: their places in the packed list of addresses, in rising order */
  contracts: number[];
  tokens: [place: number, symbol: string, decimals: number | null][];
  labels: Labels;
  events: Packed;
}
/**
 * data/b/<first three digits>.json.gz: every address that starts with these digits, and how many events concern it.
 * It always exists, so a missing file is never mistaken for "no history". Negative: there is no file, because there are too
 * many events for a web page, or because this contract can be no treasury.
 * The events of small holders are in here, and if there are too many of them, in further parts of the same form:
 * data/b/<digits>-<part>.json.gz. A larger one has a file of its own, data/holders/<address>.json.gz.
 */
export interface Bucket extends Cut {
  /** where this file belongs. Served in another place, it would say that an address has no history */
  path: string;
  holders: Record<Addr, number>;
  /** those without a file because they are apps that never held a token (`noTreasury`) */
  idle: Addr[];
  /** which of `events` concern a small holder, as steps from the one before */
  rows: Record<Addr, number[]>;
  /** small holders whose events are in a further part, and in which one */
  part?: Record<Addr, number>;
}
export interface OwnFile extends Cut {
  holder: Addr;
}
/** data/disclosures.json.gz, and the list in the repository: events up to `block` that concern everyone */
export interface Shared {
  block: number;
  logs: SlimLog[];
}
/** data/tokens.json.gz: every contract that ever emitted a confidential token's event */
export interface Tokens {
  block: number;
  tokens: Meta["tokens"];
}
export const DELEGATIONS = "delegations.json.gz"; // a Cut
export const TOKENS = "tokens.json.gz";
export const DISCLOSED = "disclosures.json.gz";
export const bucketOf = (a: Addr) => `b/${a.slice(2, 5)}.json.gz`;
export const partOf = (a: Addr, part: number) => `b/${a.slice(2, 5)}-${part}.json.gz`;
export const ownFile = (a: Addr) => `holders/${a}.json.gz`;
export const BUCKETS = 4096;

/** An app can read a value of everyone who used it. Its file would be as big as the history. */
export const MAX_EVENTS = 15_000;
/** All files together hold at most this many events, about 20 bytes each. Beyond that the largest holders lose their files first. */
export const MAX_ROWS = 8_000_000;
/** The most events that one address may have, so that all files together stay within the budget. */
export function mostEvents(counts: number[], budget = MAX_ROWS): number {
  const sizes = counts.filter((n) => n <= MAX_EVENTS).sort((a, b) => a - b);
  let sum = 0;
  for (const n of sizes) if ((sum += n) > budget) return n - 1;
  return MAX_EVENTS;
}
/**
 * A bucket with more events than this gives its largest holders their own files, and the others go into further parts. So
 * nobody can fill up a neighbour's bucket, and thousands of made-up addresses do not become thousands of files (P6-C5).
 */
export const MAX_BUCKET = 3_000;
/** The fewest events that are worth a file of their own. */
const OWN_FILE = 300;

/**
 * Contracts that no treasury can be, so they get no file: a token itself, and an app that never held a confidential token
 * and never let anybody move or read anything. They read the values of everyone who used them, which is most of the history.
 */
export function noTreasury(x: HistoryIndex, delegators: ReadonlySet<Addr>, a: Addr): boolean {
  return !!x.meta.tokens[a] || (x.contracts.has(a) && !x.s.transfers.has(a) && !x.permissions.has(a) && !delegators.has(a));
}
/** The files that depend on the history, one by one, so that they are never all in memory. */
export function* siteFiles(x: HistoryIndex, asOf: Basis, labels: Labels, budget = MAX_ROWS): Generator<[path: string, file: Bucket | OwnFile | Cut | Tokens]> {
  const { block } = asOf;
  const facts = (logs: SlimLog[], also: Addr[] = []): Cut => {
    const events = pack(logs);
    const named = addressesOf(events);
    return {
      block,
      contracts: named.flatMap((a, i) => (x.contracts.has(a) ? [i] : [])),
      tokens: named.flatMap((a, i) => (x.meta.tokens[a] ? [[i, x.meta.tokens[a].symbol, x.meta.tokens[a].decimals] as Cut["tokens"][number]] : [])),
      labels: Object.fromEntries([...new Set([...named, ...also])].flatMap((a) => (labels[a] ? [[a, labels[a]]] : []))),
      events,
    };
  };
  const at = (rows: number[]) => rows.map((i) => x.logs[i]!);
  yield [DELEGATIONS, facts(delegationsOf(x))];
  yield [TOKENS, { block, tokens: x.meta.tokens }];
  const groups = new Map<string, Addr[]>(Array.from({ length: BUCKETS }, (_, i) => [bucketOf(`0x${i.toString(16).padStart(3, "0")}`), []]));
  const delegators = new Set([...x.s.delegations.values()].map((d) => d.delegator));
  const counts: number[] = [];
  for (const a of holdersIn(x)) {
    groups.get(bucketOf(a))!.push(a);
    if (!noTreasury(x, delegators, a)) counts.push(holderRows(x, a).length);
  }
  const most = mostEvents(counts, budget);
  for (const [path, group] of groups) {
    const all = group.map((a) => ({ a, rows: holderRows(x, a) })).sort((p, q) => p.rows.length - q.rows.length || (p.a < q.a ? -1 : 1));
    const holders: Bucket["holders"] = {};
    const idle: Addr[] = [];
    const parts: (typeof all)[] = [[]];
    const part: Record<Addr, number> = {};
    let used = 0;
    for (const { a, rows } of all) {
      const none = noTreasury(x, delegators, a);
      if (none && !x.meta.tokens[a]) idle.push(a);
      // An app can be here without any event that is shown: it only let somebody read through it.
      if (rows.length > most || (none && rows.length)) {
        holders[a] = -rows.length;
        continue;
      }
      holders[a] = rows.length;
      if (used + rows.length > MAX_BUCKET) {
        if (rows.length > OWN_FILE) {
          yield [ownFile(a), { holder: a, ...facts(at(rows), [a]) }];
          continue;
        }
        parts.push([]);
        used = 0;
      }
      used += rows.length;
      parts.at(-1)!.push({ a, rows });
      if (parts.length > 1) part[a] = parts.length - 1;
    }
    for (const [k, small] of parts.entries()) {
      const union = [...new Set(small.flatMap((s) => s.rows))].sort((p, q) => p - q);
      const place = new Map(union.map((row, i) => [row, i]));
      const steps = (rows: number[]) => rows.map((r, i) => place.get(r)! - (i ? place.get(rows[i - 1]!)! : 0));
      const main = k ? { holders: {}, idle: [] } : { holders, idle, ...(parts.length > 1 ? { part } : {}) };
      const here = k ? partOf(small[0]!.a, k) : path;
      yield [here, { path: here, ...main, rows: Object.fromEntries(small.map((s) => [s.a, steps(s.rows)])), ...facts(at(union), small.map((s) => s.a)) }];
    }
  }
}

export function metaOf(c: Cut): Meta {
  const named = addressesOf(c.events);
  const at = (i: number) => {
    if (!named[i]) throw new Error("the packed events are damaged");
    return named[i];
  };
  return { contracts: c.contracts.map(at), tokens: Object.fromEntries(c.tokens.map(([i, symbol, decimals]) => [at(i), { symbol, decimals }])) };
}
/** One small holder's part of its bucket. Null: it has a file of its own. */
export function fromBucket(b: Bucket, holder: Addr, asOf: Basis, logs: SlimLog[] = unpack(b.events), meta: Meta = metaOf(b)): HolderFile | null {
  const steps = b.rows[holder];
  if (!steps) return null;
  // The first one says where to begin, and each of the others goes forward. A repeated event would hide another one.
  if (steps.some((s, k) => k > 0 && !(s > 0))) throw new Error("the packed events are damaged");
  let i = 0;
  return { format: 2, holder, asOf, meta, labels: b.labels, logs: steps.map((s) => logs[(i += s)]!) };
}
export const fromOwn = (f: OwnFile, asOf: Basis): HolderFile => ({ format: 2, holder: f.holder, asOf, meta: metaOf(f), labels: f.labels, logs: unpack(f.events) });
/** What is known about addresses, from two files. */
export const bothMeta = (a: Meta, b: Meta): Meta => ({ contracts: [...new Set([...a.contracts, ...b.contracts])].sort(), tokens: { ...a.tokens, ...b.tokens } });
