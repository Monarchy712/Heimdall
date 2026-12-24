import { isAddress, parseAbi } from "viem";
import { patient, type Patience } from "../lib/patient.js";
import { isMissingHistory, isRateLimit, messageOf, OurWords, plainly } from "../lib/errors.js";
import { addressesIn, readMeta } from "../lib/meta.js";
import { multicall } from "../lib/multicall.js";
import { pool } from "../lib/pool.js";
import type { Hex, LogFilter, RawLog, Rpc } from "../lib/rpc.js";
import { onlyAsked, slim, TOKEN_TOPICS, type SlimLog } from "../lib/slim.js";
import { REGISTRY_ABI, TOKEN_ABI, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { askAll } from "./ask.js";
import { low, toEvent, type Addr } from "./events.js";
import { exposure, ownValues, type Exposure } from "./exposure.js";
import { fixPlan, type Plan } from "./fix.js";
import { lateValues, madeIn, mayBeOlder } from "./fresh.js";
import { reduce, type State } from "./reducer.js";
import { HistoryProblem, scanReport, type ScanReport } from "./report.js";
import { unpack } from "./pack.js";
import { bothMeta, bucketOf, DELEGATIONS, fromBucket, fromOwn, metaOf, ownFile, partOf, TOKENS, type Bucket, type Cut, type OwnFile, type SiteIndex, type Tokens } from "./site.js";
import { addressesNamed, holderFile, indexHistory, mergeLogs, type HolderFile } from "./slice.js";
import type { Meta } from "./tape.js";

/**
 * What the web app does with an address (P5-C1): the holder's part of the published history, then every new event from a
 * public provider, then a question to the chain about each finding. Pure but for the functions it is given: it has no
 * Node import and no address of its own.
 *
 * Rule: a result is never shown as current if the new events could not be read, and never shown at all if the saved
 * history could not be read.
 */
export type Code = "not an address" | "typing mistake" | "no data" | "being updated" | "damaged" | "too large" | "not a treasury" | "old browser";
export class LoadError extends OurWords {
  constructor(
    public code: Code,
    message: string,
  ) {
    super(message);
  }
}

/** Read one JSON file of the site's `data` folder, unpacked if its name ends in ".gz". Null if it does not exist. */
export type GetJson = (path: string, fresh?: boolean) => Promise<unknown>;

export interface Provider {
  name: string;
  rpc: Rpc;
  /** blocks per log query */
  window: number;
  /** contracts per log query; null: it also answers without naming a contract */
  contracts: number | null;
  /** ms after which it answers again when it has refused because of too many questions; asking earlier makes it worse */
  rest?: number;
  lanes: number;
}

export function parseAddress(input: string): Addr {
  const t = input.trim();
  if (!isAddress(t, { strict: false })) throw new LoadError("not an address", "This is not an address. An address starts with 0x, followed by 40 characters from 0 to 9 and a to f.");
  const body = t.slice(2);
  // Capital letters are a checksum. All small or all capital letters carry none.
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && !isAddress(t)) throw new LoadError("typing mistake", "This address has a typing mistake: its small and capital letters do not fit together. Copy it again.");
  return low(t);
}

export interface Saved {
  holder: Addr;
  index: SiteIndex;
  delegations: SlimLog[];
  tokens: Tokens["tokens"];
  /** null: the address had no history when the snapshot was made */
  file: HolderFile | null;
  /** the same report, with the same hash, as `heimdall scan` gives for this block */
  report: ScanReport;
}

const NO_DATA = "The saved history could not be loaded, so nothing can be said about this address. Check your connection and try again.";
export async function loadSaved(holder: Addr, get: GetJson): Promise<Saved> {
  const read = async (path: string, again: boolean) => {
    try {
      return await get(path, again);
    } catch (e) {
      if (e instanceof LoadError) throw e;
      throw new LoadError("no data", NO_DATA);
    }
  };
  // The site changes several times a day. Files of two versions must not be mixed, so load all of them once more if they differ.
  for (const again of [false, true]) {
    const [index, bucket, shared, tokens] = (await Promise.all(["index.json", bucketOf(holder), DELEGATIONS, TOKENS].map((p) => read(p, again)))) as [SiteIndex | null, Bucket | null, Cut | null, Tokens | null];
    if (!index || !bucket || !shared || !tokens) throw new LoadError("no data", NO_DATA);
    const size = bucket.holders[holder] ?? 0;
    const command = `The command line can scan it: npm run heimdall -- scan ${holder}`;
    if (size < 0 && tokens.tokens[holder]) throw new LoadError("not a treasury", `This is the contract of a token. By design it can read every balance and payment of its holders. Look up a holder instead. ${command}`);
    if (size < 0 && bucket.idle.includes(holder)) throw new LoadError("not a treasury", `This is the contract of an app. It never held a confidential token and never let anybody move or read one. It can read ${size === -1 ? "a value" : "values"} that its users gave it. ${command}`);
    if (size < 0) throw new LoadError("too large", `This address has ${-size} events, too many for a web page. That is normal for an app. It can also mean that somebody sent it many worthless events. ${command}`);
    const k = bucket.part?.[holder];
    const part = size && k ? ((await read(partOf(holder, k), again)) as Bucket | null) : bucket;
    const own = size && !k && !bucket.rows[holder] ? ((await read(ownFile(holder), again)) as OwnFile | null) : null;
    const { block } = index.asOf;
    if ([bucket.block, shared.block, tokens.block, ...(own ? [own.block] : []), ...(part ? [part.block] : [])].some((b) => b !== block) || (size && !part?.rows[holder] && !own)) {
      if (!again) continue;
      throw new LoadError("being updated", "The saved history is being updated right now. Try again in a minute.");
    }
    const damaged = () => new LoadError("damaged", "The saved history of this address is damaged, so nothing is shown. Try again later.");
    // The files of other addresses would look like an address without a history.
    if (bucket.path !== bucketOf(holder) || (part && k && part.path !== partOf(holder, k))) throw damaged();
    let file: HolderFile | null = null;
    let delegations: SlimLog[];
    let sharedMeta: Meta;
    try {
      delegations = unpack(shared.events);
      sharedMeta = metaOf(shared);
      if (size) file = own ? fromOwn(own, index.asOf) : fromBucket(part!, holder, index.asOf);
    } catch {
      throw damaged();
    }
    if (file && (file.holder !== holder || file.logs.length !== size)) throw damaged();
    if (file) file = { ...file, meta: bothMeta(file.meta, sharedMeta), labels: { ...shared.labels, ...file.labels } };
    try {
      const report = scanReport(holder, mergeLogs(file?.logs ?? [], delegations).map(toEvent), file?.meta ?? sharedMeta, index.asOf, file?.labels ?? shared.labels);
      return { holder, index, delegations, tokens: tokens.tokens, file, report };
    } catch (e) {
      if (e instanceof HistoryProblem) throw damaged();
      throw e;
    }
  }
  throw new Error("unreachable");
}

/** The events after the snapshot that can concern the holder, from one provider. */
export interface Fresh {
  by: string;
  block: number;
  hash: Hex;
  timestamp: number;
  logs: SlimLog[];
  meta: Meta;
  unsure: Set<Hex>;
}
/** About a day. Beyond that the page would load tens of megabytes, and the data job has a problem anyway. */
export const MAX_GAP = 220_000;
const topic = (a: Addr): Hex => `0x${a.slice(2).padStart(64, "0")}`;
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));
export class TooOld extends OurWords {}
/** Two computers' clocks can differ a little. A block from much later would make every permission with an end look over. */
const AHEAD = 120;
const notFromTheFuture = (timestamp: bigint, clock: () => number) => {
  if (Number(timestamp) > clock() / 1000 + AHEAD) throw new OurWords("its newest block is from the future, or the clock of this computer is slow");
};

/** How often to wait for a provider that is too busy: long only if there is no other one left to ask. */
export const patience = (last: boolean, p: Provider): Patience => (p.rest ? { waitMs: p.rest, tries: last ? 3 : 1, together: true } : { waitMs: 400, tries: last ? 5 : 1 });

export async function loadFresh(s: Saved, p: Provider, clock: () => number = Date.now, onProgress: (done: number, of: number) => void = () => {}, last = true): Promise<Fresh> {
  const { holder, index } = s;
  const { block: from, blockHash } = index.asOf;
  const ask = <T>(f: () => Promise<T>) => patient(f, patience(last, p));
  const [head, then] = await Promise.all([ask(() => p.rpc.blockNumber("finalized")).then(Number), ask(() => p.rpc.getBlockHeader(BigInt(from)))]);
  if (then.hash !== blockHash) throw new OurWords(`it has another block ${from} than the saved history`);
  const to = Math.max(head, from);
  const header = to === from ? then : await ask(() => p.rpc.getBlockHeader(BigInt(to)));
  const behind = Math.round(clock() / 1000 - Number(header.timestamp));
  if (behind > 600) throw new OurWords(`its newest block is ${Math.round(behind / 60)} minutes old, or the clock of this computer is fast`);
  notFromTheFuture(header.timestamp, clock);
  if (to - from > MAX_GAP) throw new TooOld(`the saved history ends ${to - from} blocks ago`);

  // The last events before the snapshot are asked for again. A provider that does not return them has a hole.
  const { anchor } = index;
  const start = anchor[0]?.[0] ?? from + 1;
  const ranges = (a: number) => Array.from({ length: Math.ceil((to - a + 1) / p.window) }, (_, i) => [a + i * p.window, Math.min(to, a + (i + 1) * p.window - 1)] as const);
  let [done, of] = [0, 0];
  const read = async (jobs: { filter: LogFilter; range: readonly [number, number] }[]) => {
    of += jobs.length;
    const parts = await pool(jobs, p.lanes, async ({ filter, range: [a, b] }) => {
      const logs = onlyAsked(await ask(() => p.rpc.getLogs(filter, BigInt(a), BigInt(b))), filter, a, b);
      onProgress(++done, of);
      return logs;
    });
    return (parts.flat() as RawLog[]).filter((l) => !l.removed).map(slim);
  };
  const acl = await read(ranges(start).map((range) => ({ range, filter: { address: CHAIN.acl, topics: [] } })));
  const seen = new Set(acl.map((l) => JSON.stringify(l).toLowerCase()));
  if (anchor.some((l) => !seen.has(JSON.stringify(l).toLowerCase()))) throw new OurWords("it does not return events that are known to exist");
  const news = acl.filter((l) => l[0] > from);

  // Token events: payments and operators that name the holder, and every change of an observer. A token that appeared
  // after the snapshot is known because it gave somebody access to a value.
  // One question asks for every event of these contracts, and the holder's are picked out here. Three questions that name
  // the holder find the same, but with a saved history 3 hours old they were 300 for one visit, and PublicNode refused
  // (23 Dec 2026). The busiest 10,000 blocks so far have 753 such events, less than 1 MB.
  const me = topic(holder);
  const concerns = (l: SlimLog) => l[5][0] === TOPIC.OBSERVER_SET || l[5].slice(1, 3).some((t) => t.toLowerCase() === me);
  const filters: Hex[][] = p.contracts === null ? [[]] : chunks([...new Set([...Object.keys(s.tokens), ...callersIn(news)])] as Hex[], p.contracts);
  const about = (address: Hex[]): LogFilter => ({ ...(address.length ? { address } : {}), topics: [TOKEN_TOPICS] });
  // Anybody can fill a known token's list with events that name nobody. If a provider cannot give all of them, the three
  // questions that name the holder still work (P7-F). A provider that is only too busy would refuse those as well.
  const narrow = (address: Hex[]): LogFilter[] => {
    const where = address.length ? { address } : {};
    const others = TOKEN_TOPICS.filter((t) => t !== TOPIC.OBSERVER_SET);
    return [{ ...where, topics: [others, me] }, { ...where, topics: [others, null, me] }, { ...where, topics: [TOPIC.OBSERVER_SET] }];
  };
  const ofTokens = async (range: readonly [number, number], f: Hex[]) => {
    try {
      return await read([{ range, filter: about(f) }]);
    } catch (e) {
      if (isRateLimit(messageOf(e)) || isMissingHistory(messageOf(e))) throw e;
      return read(narrow(f).map((filter) => ({ range, filter })));
    }
  };
  const tokens = to > from ? (await pool(ranges(from + 1).flatMap((range) => filters.map((f) => [range, f] as const)), p.lanes, ([range, f]) => ofTokens(range, f))).flat() : [];
  const logs = mergeLogs(news, tokens.filter(concerns));

  // Is a value that is new to the holder new at all? (P5-A2)
  const saved = reduce(mergeLogs(s.file?.logs ?? [], s.delegations).map(toEvent), from);
  const late = lateValues(saved, logs.map(toEvent), holder, new Set(s.file?.meta.contracts ?? []));
  const made = new Map<Hex, Set<Hex>>();
  await pool([...new Set(late.flatMap((l) => l.tx ?? []))].slice(0, 60), p.lanes, async (tx) => {
    try {
      made.set(tx, madeIn((await ask(() => p.rpc.getReceipt!(tx))).logs));
    } catch {
      // no receipt, no proof: the value stays in the list
    }
  });
  const at = { block: to, hash: header.hash, timestamp: Number(header.timestamp) };

  // Only addresses that the saved file does not describe need a look.
  const all = mergeLogs(mergeLogs(s.file?.logs ?? [], s.delegations), logs);
  const events = all.map(toEvent);
  const relevant = holderFile(indexHistory(reduce(events, to), all, events, { contracts: [], tokens: {} }), holder, index.asOf, {}).logs;
  const known = addressesNamed([...(s.file?.logs ?? []), ...s.delegations]);
  const unknown = addressesIn(relevant).all.filter((a) => !known.has(a) && !(a in s.tokens));
  const meta = await readMeta(p.rpc, relevant, BigInt(to), unknown, { ...patience(last, p), concurrency: p.lanes });
  return { by: p.name, ...at, logs, meta, unsure: mayBeOlder(late, made) };
}
const callersIn = (logs: SlimLog[]): Addr[] => [...new Set(logs.map(toEvent).flatMap((e) => (e.kind === "allow" ? [e.caller] : [])))];

/** Everything the screens show. `fresh` null: only the saved history, which is then not called current. */
export interface Result {
  map: Exposure;
  plan: Plan;
  state: State;
  meta: Meta;
  /** the block up to which every event was read */
  asOf: { block: number; timestamp: number };
  /** the time at which permissions are judged: that block's, or a later one if the chain was asked later */
  now: number;
}
/** Events of the holder's own transactions, which are in a block but may not be in `fresh` yet. */
export interface Own {
  logs: SlimLog[];
  block: number;
  timestamp: number;
}
export function result(s: Saved, fresh: Fresh | null, own: Own | null = null, later = 0): Result {
  const logs = mergeLogs(mergeLogs(mergeLogs(s.file?.logs ?? [], s.delegations), fresh?.logs ?? []), own?.logs ?? []);
  const base = fresh ?? { block: s.index.asOf.block, timestamp: s.index.asOf.timestamp };
  const asOf = { block: base.block, timestamp: base.timestamp };
  const now = Math.max(asOf.timestamp, own?.timestamp ?? 0, later);
  const state = reduce(logs.map(toEvent), Math.max(asOf.block, own?.block ?? 0));
  const p = state.problems[0];
  if (p) throw new HistoryProblem(`the event list is not a possible history: ${p.event}: ${p.detail}`);
  const named = addressesNamed(logs);
  const tokens = Object.fromEntries(Object.entries(s.tokens).filter(([a]) => named.has(a as Addr)));
  const meta: Meta = { contracts: [...new Set([...(s.file?.meta.contracts ?? []), ...Object.keys(tokens), ...(fresh?.meta.contracts ?? [])])] as Addr[], tokens: { ...fresh?.meta.tokens, ...tokens, ...s.file?.meta.tokens } };
  const map = exposure(state, s.holder, now, meta, fresh?.unsure);
  return { map, plan: fixPlan(map), state, meta, asOf, now };
}

/** What the chain itself says about the findings on screen, from a provider that did not build the saved history. */
export interface Check {
  by: string;
  block: number;
  timestamp: number;
  /** by finding: does the chain agree? null: the contract did not answer */
  findings: Record<string, boolean | null>;
  /** is the newest balance in the history the one that the token has now? If not, a payment is missing */
  balances: { token: Addr; symbol: string; same: boolean | null }[];
  /** tokens in Zama's own list; null if the list could not be read */
  registry: Addr[] | null;
}
export const REGISTRY_CALL = { to: CHAIN.registry, abi: REGISTRY_ABI, functionName: "getTokenConfidentialTokenPairs", args: [] } as const;
/** The confidential tokens in Zama's answer that it has not withdrawn. null: no answer. */
export function validTokens(answer: unknown): Addr[] | null {
  const pairs = answer as readonly { confidentialTokenAddress: Hex; isValid: boolean }[] | null;
  return pairs && pairs.filter((x) => x.isValid).map((x) => low(x.confidentialTokenAddress));
}
export async function checkNow(r: Result, p: Provider, last = true, clock: () => number = Date.now): Promise<Check> {
  const block = Math.max(r.asOf.block, Number(await patient(() => p.rpc.blockNumber("finalized"), patience(last, p))));
  const header = await patient(() => p.rpc.getBlockHeader(BigInt(block)), patience(last, p), (m) => /not found/.test(m));
  notFromTheFuture(header.timestamp, clock);
  const holder = low(r.map.holder);
  const asks = r.plan.findings.flatMap((f) => f.ask.map((ask) => ({ id: f.id, ask })));
  const { latestBalance } = ownValues(r.state, holder, new Set(r.meta.contracts));
  const held = [...latestBalance.keys()];
  const [answers, balances] = await Promise.all([
    patient(() => askAll(p.rpc, asks.map((a) => a.ask), block, Number(header.timestamp)), patience(last, p)),
    patient(() => multicall(p.rpc, [...held.map((to) => ({ to, abi: TOKEN_ABI, functionName: "confidentialBalanceOf", args: [holder] })), REGISTRY_CALL], BigInt(block)), patience(last, p)),
  ]);
  const findings: Check["findings"] = {};
  asks.forEach(({ id }, i) => {
    const [before, now] = [findings[id], answers[i]!];
    findings[id] = before === false || now === false ? false : before === null || now === null ? null : true;
  });
  return {
    by: p.name,
    block,
    timestamp: Number(header.timestamp),
    findings,
    balances: held.map((t, i) => ({ token: t, symbol: r.meta.tokens[t]?.symbol || t, same: balances[i] === null ? null : low(balances[i] as string) === latestBalance.get(t) })),
    registry: validTokens(balances.at(-1)),
  };
}

export interface View extends Result {
  saved: Saved;
  /** loading: the new events are on their way; then either `fresh` is set or `stale` says why not */
  phase: "saved" | "current" | "stale";
  fresh: Fresh | null;
  own: Own | null;
  /** `old`: the saved history that this page has is too old, and the site may have a newer one */
  stale: { text: string; failed: { provider: string; why: string }[]; old?: true } | null;
  check: Check | null;
  /** providers that failed on the way to a result, also when another one worked */
  failed: { provider: string; for: string; why: string }[];
}

/** The whole way from an address to a checked result. `show` is called with every state worth showing. */
export async function load(input: string, get: GetJson, providers: { events: Provider[]; views: Provider[] }, show: (v: View) => void = () => {}, clock?: () => number, onProgress?: (done: number, of: number) => void): Promise<View> {
  const saved = await loadSaved(parseAddress(input), get);
  let view: View = { saved, ...result(saved, null), phase: "saved", fresh: null, own: null, stale: null, check: null, failed: [] };
  show(view);
  view = await refresh(view, providers, clock, onProgress);
  show(view);
  if (view.phase !== "current") return view;
  view = await recheck(view, providers.views, clock);
  show(view);
  return view;
}

/** The same view with more of the holder's own events, or at a later time. What was added before stays. */
export function extend(v: View, more: Own | null, later = 0): View {
  const own = more && v.own ? { logs: mergeLogs(v.own.logs, more.logs), block: Math.max(v.own.block, more.block), timestamp: Math.max(v.own.timestamp, more.timestamp) } : (more ?? v.own);
  return { ...v, own, ...result(v.saved, v.fresh, own, Math.max(v.now, later)) };
}
/** Are the events of this block, or the holder's own transaction in it, part of the view? */
export const covers = (v: View, block: number) => Math.max(v.asOf.block, v.own?.block ?? 0) >= block;

/** Read the new events with the first provider that can. */
export async function refresh(v: View, providers: { events: Provider[] }, clock?: () => number, onProgress?: (done: number, of: number) => void): Promise<View> {
  const failed: { provider: string; why: string }[] = [];
  let old: true | undefined;
  // One provider alone can name a block that does not exist yet, so the others are asked too: it costs them two questions.
  for (const p of providers.events) {
    try {
      const fresh = await loadFresh(v.saved, p, clock, onProgress, p === providers.events.at(-1));
      return { ...v, ...result(v.saved, fresh, v.own), fresh, phase: "current", stale: null, check: null, failed: failed.map((f) => ({ ...f, for: "new events" })) };
    } catch (e) {
      if (e instanceof TooOld) old = true;
      failed.push({ provider: p.name, why: plainly(e) });
    }
  }
  const text = old ? "The saved history is more than a day old, so newer changes are missing." : "No provider could supply the newest events, so changes after the saved history are missing.";
  return { ...v, ...result(v.saved, null), fresh: null, check: null, phase: "stale", stale: { text, failed, ...(old ? { old } : {}) }, failed: failed.map((f) => ({ ...f, for: "new events" })) };
}

const DECIMALS = parseAbi(["function decimals() view returns (uint8)"]);
/**
 * Zama's list, and the decimals of tokens that are newer than the saved history, from one more provider. The one that
 * supplied the newest events also counts as a second voice about the list, but not about the decimals: it named them.
 */
async function secondNames(v: View, others: Provider[]): Promise<{ registry: Addr[]; decimals: Map<Addr, number | null> } | null> {
  const newer = (Object.keys(v.fresh?.meta.tokens ?? {}) as Addr[]).filter((t) => !v.saved.tokens[t]);
  for (const p of others) {
    try {
      const r = await patient(() => multicall(p.rpc, [REGISTRY_CALL, ...newer.map((to) => ({ to, abi: DECIMALS, functionName: "decimals", args: [] }))], BigInt(v.asOf.block)), patience(false, p));
      const registry = validTokens(r[0]);
      if (registry) return { registry, decimals: new Map(newer.map((t, i) => [t, r[i + 1] === null || p.name === v.fresh?.by ? null : Number(r[i + 1])])) };
    } catch {
      // the next one
    }
  }
  return null;
}
/** Decimals that two providers do not agree on are not known. */
function withDecimals(v: View, second: ReadonlyMap<Addr, number | null>): View {
  const { fresh } = v;
  const wrong = [...second].filter(([t, d]) => fresh!.meta.tokens[t]!.decimals !== d);
  if (!wrong.length) return v;
  const tokens = { ...fresh!.meta.tokens, ...Object.fromEntries(wrong.map(([t]) => [t, { ...fresh!.meta.tokens[t]!, decimals: null }])) };
  return { ...v, fresh: { ...fresh!, meta: { ...fresh!.meta, tokens } } };
}

/** Ask the chain about every finding. Never the provider that supplied a part of the saved history. */
export async function recheck(v: View, views: Provider[], clock?: () => number): Promise<View> {
  const failed = v.failed.filter((f) => f.for !== "the check");
  const others = views.filter((x) => !v.saved.index.builtFrom.includes(x.name) && x.name !== v.fresh?.by);
  for (const p of others) {
    try {
      // A token is in Zama's list only if two providers say so: that tag, and a total without a warning, rest on it.
      const [one, second] = await Promise.all([checkNow(v, p, p === others.at(-1), clock), secondNames(v, [...others, ...views.filter((x) => !others.includes(x))].filter((x) => x !== p))]);
      const check: Check = { ...one, registry: one.registry && second && one.registry.filter((t) => second.registry.includes(t)) };
      // A permission can run out between the page's block and this answer. Then it is over, and nothing contradicts it.
      const now = extend(second ? withDecimals(v, second.decimals) : v, null, check.timestamp);
      const left = new Set(now.plan.findings.map((f) => f.id));
      return { ...now, check: { ...check, findings: Object.fromEntries(Object.entries(check.findings).filter(([id]) => left.has(id))) }, failed };
    } catch (e) {
      failed.push({ provider: p.name, for: "the check", why: plainly(e) });
    }
  }
  return { ...v, check: null, failed };
}
