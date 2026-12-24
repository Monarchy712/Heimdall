import { describe, low, toEvent, type Addr, type Ev } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { builders, readTape, type Tape } from "../core/tape.js";
import { compareLists, COVERS, firstAnswer, scope, tokensOf, verifyStates, type Checkpoint, type Mismatch, type Pairs, type StateSource } from "../core/verify.js";
import { TOPIC } from "../lib/abi.js";
import { canonicalHash } from "../lib/canonical.js";
import { chainView } from "../lib/chainview.js";
import { CHAIN } from "../lib/chains.js";
import { HistoryError } from "../lib/history.js";
import { errorMessage, log } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { checkSources, publicSources, sameProvider, type Source } from "../lib/sources.js";
import { slim, TOKEN_TOPICS, type SlimLog } from "../lib/windows.js";
import { VERSION } from "../version.js";
import { basis, requireAddress, type Basis } from "./scan.js";
import { aclEvents, receipts, tokenEvents, wholeBlocks } from "./second.js";
import { eventsSince, type Live } from "./tape.js";

export interface VerifyReport {
  tool: string;
  holder: Addr;
  asOf: Basis;
  /** the recent block this run extended the event list to, in memory only */
  live: { block: number; hash: Hex; timestamp: number; newEvents: number } | null;
  verdict: "PASS" | "FAIL" | "INCOMPLETE";
  conclusion: string;
  /** what this verdict stands for, and what it does not */
  covers: { yes: string[]; no: string[] };
  states: { checkpoints: Checkpoint[]; independentCheckpoints: number; pairs: Pairs; everyAccount: boolean; accountsEver: number; noAnswer: { token: Addr; held: boolean }[] };
  /** the event list compared with a provider that did not build the tape */
  eventList: {
    aclEvents: number | null;
    tokenEvents: number | null;
    transactions: number | null;
    receiptEvents: number | null;
    blocks: number | null;
    blockEvents: number | null;
    /** false if only the provider that built the tape could serve whole blocks */
    blocksIndependent: boolean;
    /** checks that no independent provider could answer: any entry here rules out PASS */
    notChecked: string[];
  };
  mismatches: Mismatch[];
  mismatchCount: number;
  exposureConclusion: string;
  run?: unknown;
  hashes: { report: Hex };
}

export interface VerifyOptions {
  checkpoints?: number;
  everyAccount?: boolean;
  /** blocks to compare through receipts */
  sampleBlocks?: number;
}

type Listed = Promise<{ logs: SlimLog[]; calls: number }>;
/** Everyone `verify` asks. A provider is independent if it did not build the tape (ADR-012). */
export interface Providers {
  /** in order of preference, independent ones first */
  states: StateSource[];
  /** events after the tape's last block up to a recent finalized one, from the kind of source that builds tapes */
  since(): Promise<Live>;
  /** the second, independent event list */
  logs: { name: string; acl(from: number, to: number): Listed; tokens(tokens: Addr[], from: number, to: number): Listed } | null;
  /** in order of preference, independent ones first */
  receipts: { name: string; independent: boolean; of(hashes: Hex[]): Promise<SlimLog[]>; blocks(blocks: number[]): Promise<SlimLog[]> }[];
  /** name the event behind a difference that the rebuilt state cannot name */
  locate?(m: Mismatch, tape: SlimLog[]): Promise<string | null>;
}

/** Fixed sample of blocks: half with events, half that the tape calls quiet. */
export function sampleBlocks(logs: SlimLog[], from: number, to: number, n: number): number[] {
  const busy = [...new Set(logs.map((l) => l[0]))];
  const has = new Set(busy);
  const out = new Set<number>();
  const half = Math.floor(n / 2);
  for (let i = 0; i < half; i++) out.add(busy[Math.floor((i * (busy.length - 1)) / Math.max(1, half - 1))]!);
  for (let i = 0; out.size < n && i < 10 * n; i++) {
    const b = from + Math.floor(((to - from) * (i * 7 + 3)) / (10 * n * 7));
    if (!has.has(b)) out.add(b);
  }
  return [...out].sort((a, b) => a - b);
}

/** Look up on chain the event that a mismatch says is missing, so the report can name it exactly. */
async function locate(s: Source, m: Mismatch, tape: SlimLog[], from: number): Promise<string | null> {
  if (!m.find) return null;
  if ("handle" in m.find) {
    const { handle, account } = m.find;
    const view = chainView(s.rpc, { maxPairs: s.maxPairs });
    let lo = from - 1; // not allowed here
    let hi = m.block; // allowed here
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await view.matrix(mid, [handle], [account])).allowed[0]) hi = mid;
      else lo = mid;
    }
    const logs = (await s.rpc.getLogs({ address: CHAIN.acl, topics: [TOPIC.ALLOWED] }, BigInt(hi), BigInt(hi))).map(slim).map(toEvent);
    const e = logs.find((x) => x.kind === "allow" && x.handle === handle && x.account === account);
    return e ? describe(e) : null;
  }
  const word = (a: Addr): Hex => `0x${a.slice(2).padStart(64, "0")}`;
  const filter = "delegation" in m.find
    ? { address: CHAIN.acl as Hex, topics: [[TOPIC.DELEGATED, TOPIC.REVOKED], word(m.find.delegation.delegator), word(m.find.delegation.delegate)] }
    : { address: m.find.operator.token, topics: [[TOPIC.OPERATOR_V1, TOPIC.OPERATOR_V2], word(m.find.operator.holder), word(m.find.operator.operator)] };
  const theirs: SlimLog[] = [];
  for (let f = from; f <= m.block; f += Number(s.window)) theirs.push(...(await s.rpc.getLogs(filter, BigInt(f), BigInt(Math.min(m.block, f + Number(s.window) - 1)))).map(slim));
  const mine = tape.filter((l) => l[0] <= m.block && l[4] === low(filter.address) && filter.topics[0]!.includes(l[5][0]!) && l[5][1] === filter.topics[1] && l[5][2] === filter.topics[2]);
  return compareLists(mine, theirs, "the chain")[0]?.event ?? null;
}

/** How many recent blocks every provider keeps state for. */
const RECENT = 8_000;
/** Runs within a few minutes of each other use the same recent block, and so the same downloads. */
const STEP = 1_000;

/** The real providers: the configured ones, then the public keyless ones that pass the history guard. */
export async function connect(all: Source[], tape: Tape, extra: Source[] = publicSources()): Promise<Providers & { calls: () => number; names: string[] }> {
  const { fromBlock } = tape.manifest;
  const built = builders(tape.manifest);
  const checked = await checkSources([...all, ...extra]);
  const full = checked.filter((c) => c.history.ok).map((c) => c.source);
  if (!full.length) throw new HistoryError(`no RPC holds chain history back to block ${CHAIN.aclDeployBlock}`);
  const independent = (s: Source) => !built.some((b) => sameProvider(b, s.name));
  const builder = full.find((s) => !independent(s));
  const second = all.find(independent);
  const views = new Map<string, ReturnType<typeof chainView>>();
  const state = (s: Source, since?: number): StateSource => {
    const view = views.get(s.name) ?? chainView(s.rpc, { maxPairs: s.maxPairs });
    views.set(s.name, view);
    return { name: s.name, independent: independent(s), since, view };
  };
  const states: StateSource[] = [];
  if (second) {
    const latest = await second.rpc.blockNumber("latest").catch(() => null); // one provider that is down does not stop the others
    if (latest !== null) states.push(state(second, Number(latest) - RECENT));
  }
  // A gateway in front of mixed nodes can pass the guard once and refuse the next request, so it goes after the others.
  for (const s of [...full.filter((x) => extra.includes(x)), ...full.filter((x) => !extra.includes(x) && independent(x)), ...(builder ? [builder] : [])]) states.push(state(s));
  const order = [...full.filter((x) => extra.includes(x)), ...all.filter(independent), ...(builder ? [builder] : [])];
  return {
    names: full.map((s) => s.name),
    calls: () => [...views.values()].reduce((n, v) => n + v.calls(), 0),
    states,
    async since() {
      const s = full.find((x) => x.openLogs);
      if (!s || s === second) throw new Error("no second provider serves open log queries");
      return eventsSince(tape, s, STEP);
    },
    logs: second ? { name: second.name, acl: (from, to) => aclEvents(second, from, to), tokens: (tokens, from, to) => tokenEvents(second, tokens, from, to) } : null,
    receipts: order.map((s) => ({ name: s.name, independent: independent(s), of: async (hashes) => (await receipts(s, hashes)).logs, blocks: (blocks) => wholeBlocks(s, blocks) })),
    locate: builder ? (m, logs) => locate(builder, m, logs, fromBlock) : undefined,
  };
}

export async function verify(address: string, all: Source[], o: VerifyOptions = {}, tape: Tape = readTape()): Promise<VerifyReport> {
  requireAddress(address);
  const p = await connect(all, tape);
  const r = await verifyWith(address, tape, p, o);
  return { ...r, run: { ...(r.run as object), viewCalls: p.calls(), providers: p.names } };
}

const reason = (e: unknown) => errorMessage(e).split("|").at(-1)!.trim().slice(0, 120);

export async function verifyWith(address: string, tape: Tape, p: Providers, o: VerifyOptions = {}): Promise<VerifyReport> {
  requireAddress(address);
  const t0 = Date.now();
  const seconds = () => Math.round((Date.now() - t0) / 1000);
  const holder = low(address);
  const { fromBlock: from, pinned } = tape.manifest;
  const notChecked: string[] = [];
  const skip = (name: string, e: unknown) => {
    log("verify.notChecked", { check: name, reason: errorMessage(e).slice(0, 200) });
    notChecked.push(`${name} (${reason(e)})`);
    return null;
  };

  // The tape ends at a block whose state many providers no longer keep, so the list is extended to a recent one.
  const live = await p.since().catch((e: unknown) => skip("events since the tape", e));
  const logs = live ? [...tape.logs, ...live.logs] : tape.logs;
  const meta = live?.meta ?? tape.meta;
  const to = live?.block ?? pinned.block;
  if (live) log("verify.live", { block: to, newEvents: live.logs.length, seconds: seconds() });
  const events: Ev[] = logs.map(toEvent);
  const final = reduce(events, to);
  const sc = scope(final, holder);
  const of = tokensOf(final, holder, new Set(meta.contracts));
  const tokens = [...of.held, ...of.early].sort();
  const txs = new Set<Hex>();
  for (const h of sc.handles) for (const g of final.grants.get(h)!.values()) txs.add(g.pos.hash);
  for (const x of [...final.operators.values()]) if (x.holder === holder) txs.add(x.pos.hash);
  const hashes = [...txs].sort();

  /** Ask the independent providers one after the other. `alsoBuilder` falls back to the tape's own provider. */
  const ask = async <T>(name: string, alsoBuilder: boolean, f: (s: Providers["receipts"][number]) => Promise<T>) => {
    let failed: unknown = new Error("no independent provider");
    for (const s of p.receipts.filter((x) => x.independent || alsoBuilder)) {
      try {
        const value = await f(s);
        log("verify.checked", { check: name, provider: s.name, seconds: seconds() });
        return { value, source: s };
      } catch (e) {
        failed = e;
      }
    }
    return skip(name, failed);
  };
  const list = async (name: string, mine: SlimLog[], f: (l: NonNullable<Providers["logs"]>) => Listed) => {
    if (!p.logs) return skip(name, "no second provider");
    try {
      const r = await f(p.logs);
      log("verify.checked", { check: name, provider: p.logs.name, seconds: seconds() });
      return { events: r.logs.length, calls: r.calls, mismatches: compareLists(mine, r.logs, p.logs.name) };
    } catch (e) {
      return skip(name, e);
    }
  };
  const acl = low(CHAIN.acl);
  const held = new Set<string>(tokens);
  const topics = new Set<string>(TOKEN_TOPICS);
  const sample = sampleBlocks(tape.logs, from, pinned.block, o.sampleBlocks ?? 20);
  const inSample = new Set(sample);
  const headers = async () => {
    const out: Mismatch[] = [];
    for (const b of live && to !== pinned.block ? [pinned, live] : [pinned]) {
      const hash = await firstAnswer(p.states, b.block, (s) => s.view.header(b.block)).then((h) => h.hash, (e: unknown) => skip(`the hash of block ${b.block}`, e));
      if (hash && hash !== b.hash) out.push({ check: "history", block: b.block, subject: `block ${b.block}`, rebuilt: b.hash, chain: hash, event: null });
    }
    return out;
  };

  const [history, states, aclList, tokenList, receiptList, blockList] = await Promise.all([
    headers(),
    verifyStates(events, holder, meta, from, to, p.states, { ...o, metaBlock: pinned.block, metaThen: tape.meta.contracts }).then((r) => {
      log("verify.states", { checkpoints: r.checkpoints.length, mismatches: r.mismatches.length, answeredBy: Object.fromEntries(r.answeredBy), seconds: seconds() });
      return r;
    }),
    list("ACL events", logs.filter((l) => l[4] === acl), (l) => l.acl(from, to)),
    list("token events", logs.filter((l) => held.has(l[4]) && topics.has(l[5][0] ?? "")), (l) => l.tokens(tokens, from, to)),
    ask("transaction receipts", false, async (s) => {
      const theirs = await s.of(hashes);
      return { events: theirs.length, mismatches: compareLists(logs.filter((l) => txs.has(l[3])), theirs, `receipts from ${s.name}`) };
    }),
    ask("whole blocks", true, async (s) => {
      const theirs = await s.blocks(sample);
      return { events: theirs.length, mismatches: compareLists(tape.logs.filter((l) => inSample.has(l[0])), theirs, `block receipts from ${s.name}`) };
    }),
  ]);

  // The list comparisons name events exactly, so they come first.
  const mismatches: Mismatch[] = [
    ...history,
    ...[aclList?.mismatches, tokenList?.mismatches, receiptList?.value.mismatches, blockList?.value.mismatches].flatMap((m) => m ?? []),
    ...states.problems.map((x): Mismatch => ({ check: "event list", block: to, subject: "order and continuity", rebuilt: x.detail, chain: "", event: x.event })),
    ...states.mismatches,
  ];
  if (p.locate) for (const m of mismatches.filter((x) => x.find && !x.event).slice(0, 5)) m.event = await p.locate(m, logs).catch(() => null);

  const checkpoints = states.checkpoints.length;
  const independentCheckpoints = states.checkpoints.filter((c) => c.independent).length;
  if (!independentCheckpoints) notChecked.push("the chain's own answers, from any provider that did not build the tape");
  const silent = states.noAnswer.filter((x) => !x.held);
  for (const x of states.unanswered) skip(`the chain's own answers at block ${x.block}`, x.error);
  for (const x of states.noAnswer) if (x.held) notChecked.push(`the balance, operators and observers on ${x.token} (the token does not answer)`);
  const verdict = mismatches.length ? "FAIL" : notChecked.length ? "INCOMPLETE" : "PASS";
  const n = (x: number) => x.toLocaleString("en-US");
  const { distinct, granted } = states.pairs;
  const share = independentCheckpoints === checkpoints ? `all ${checkpoints}` : independentCheckpoints ? `${independentCheckpoints} of them` : "none of them";
  const first = mismatches.find((m) => m.event) ?? mismatches[0];
  const compared = `${n(distinct)} different (handle, account) pairs, ${n(granted)} of them granted, at ${checkpoints} blocks, ${share} answered by a provider that did not build the tape`;
  const blocksIndependent = !!blockList?.source.independent;
  const conclusion =
    verdict === "FAIL"
      ? `The rebuild does NOT match the chain: ${n(mismatches.length)} mismatch${mismatches.length === 1 ? "" : "es"}. First: ${first!.event ?? `${first!.subject}: rebuilt ${first!.rebuilt}, chain ${first!.chain}`}`
      : `${verdict === "PASS" ? "The rebuild matches the chain, 0 mismatches." : "No mismatch found, but the check is incomplete."} Compared: ${compared}.${aclList ? ` A second provider returned the same ${n(aclList.events)} ACL events.` : ""}${blockList && !blocksIndependent ? " Whole blocks could only be compared with the provider that built the tape." : ""}${notChecked.length ? ` Not checked: ${notChecked.join("; ")}.` : ""}`;
  const report: Omit<VerifyReport, "hashes"> = {
    tool: `heimdall-fhe ${VERSION}`,
    holder,
    asOf: basis(tape),
    live: live ? { block: live.block, hash: live.hash, timestamp: live.timestamp, newEvents: live.logs.length } : null,
    verdict,
    conclusion: silent.length ? `${conclusion} ${silent.length} contract${silent.length === 1 ? " claims" : "s claim"} a permission for this address but ${silent.length === 1 ? "does" : "do"} not answer when asked, so ${silent.length === 1 ? "that claim was" : "those claims were"} not checked: ${silent.slice(0, 3).map((x) => x.token).join(", ")}${silent.length > 3 ? " and others" : ""}.` : conclusion,
    covers: COVERS,
    states: { checkpoints: states.checkpoints, independentCheckpoints, pairs: states.pairs, everyAccount: !!o.everyAccount, accountsEver: states.accountsEver, noAnswer: states.noAnswer },
    eventList: {
      aclEvents: aclList?.events ?? null,
      tokenEvents: tokenList?.events ?? null,
      transactions: receiptList ? hashes.length : null,
      receiptEvents: receiptList?.value.events ?? null,
      blocks: blockList ? sample.length : null,
      blockEvents: blockList?.value.events ?? null,
      blocksIndependent,
      notChecked,
    },
    mismatches: mismatches.slice(0, 50),
    mismatchCount: mismatches.length,
    exposureConclusion: exposure(final, holder, live?.timestamp ?? pinned.timestamp, meta).summary.conclusion,
    run: { seconds: seconds(), logCalls: (aclList?.calls ?? 0) + (tokenList?.calls ?? 0), answeredBy: Object.fromEntries(states.answeredBy), eventListFrom: p.logs?.name ?? null, receiptsFrom: receiptList?.source.name ?? null, blocksFrom: blockList?.source.name ?? null },
  };
  return { ...report, hashes: { report: canonicalHash(report) } };
}
