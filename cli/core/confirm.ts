import { ACL_ABI, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { multicall } from "../lib/multicall.js";
import { patient } from "../lib/patient.js";
import { pool } from "../lib/pool.js";
import type { Hex, LogFilter } from "../lib/rpc.js";
import { onlyAsked, slim, type SlimLog } from "../lib/slim.js";
import { low, type Addr } from "./events.js";
import { patience, type Provider } from "./load.js";
import type { Checked } from "./site.js";
import { compareLists } from "./verify.js";

/**
 * Did two providers report the same payments (P6-A2)? A balance that fits proves only that the newest payment is known:
 * with p1, p2 and p3, a provider that leaves out p2 still gives the right balance. The data job compares the saved
 * history with a second provider, and this does the same for the time after it, for one holder and one token. Pure but
 * for the providers it is given.
 */
export interface Confirmation {
  /** from the first block of the period up to this one, two providers reported the same payments */
  to: number;
  /** the whole period is confirmed */
  whole: boolean;
  /** who confirmed the blocks that the data job had not. null: nobody, or nobody had to */
  by: string | null;
  /** events that one provider returned and the other did not, or not the same */
  differs: { block: number; tx: Hex; only: string; not: string }[];
}
type Range = readonly [from: number, to: number];

/** The blocks of the period that no second provider has confirmed. */
export function gapsIn(checked: Pick<Checked, "from" | "to">[], from: number, to: number): Range[] {
  const out: Range[] = [];
  let next = from;
  for (const c of [...checked].sort((a, b) => a.from - b.from)) {
    if (c.to < next || next > to) continue;
    if (c.from > next) out.push([next, Math.min(to, c.from - 1)]);
    next = c.to + 1;
  }
  if (next <= to) out.push([next, to]);
  return out;
}

/** More questions than this would take a page too long. The next run of the data job confirms such a period. */
const MOST_CALLS = 400;
const topic = (a: Addr): Hex => `0x${a.slice(2).padStart(64, "0")}`;
const windows = ([a, b]: Range, size: number): Range[] => Array.from({ length: Math.ceil((b - a + 1) / size) }, (_, i) => [a + i * size, Math.min(b, a + (i + 1) * size - 1)] as const);

export interface Ask {
  /** which events: they are compared one by one */
  filter: LogFilter;
  gaps: Range[];
  /** the events that we have of them, and who returned those */
  mine: SlimLog[];
  from: string | null;
  /** events that certainly exist. A provider that does not return them has a hole, and its silence proves nothing */
  known: SlimLog[];
}
/** Ask the providers one after the other, until one of them can answer for all of these blocks. */
export async function askSecond(q: Ask, providers: Provider[]): Promise<Pick<Confirmation, "by" | "differs"> | null> {
  const last = Math.max(...q.gaps.map((g) => g[1]));
  const able = providers.map((p) => ({ p, ranges: q.gaps.flatMap((g) => windows(g, p.window)) })).filter(({ p, ranges }) => p.name !== q.from && ranges.length <= MOST_CALLS);
  for (const { p, ranges } of able) {
    // While somebody else is left, one that is too busy gets one more chance. A person waits for this.
    const ask = <T>(f: () => Promise<T>) => patient(f, p.rest ? patience(false, p) : { waitMs: 400, tries: p === able.at(-1)!.p ? 3 : 1 });
    try {
      if (Number(await ask(() => p.rpc.blockNumber("finalized"))) < last) continue;
      const same = (a: SlimLog, b: SlimLog) => JSON.stringify(a).toLowerCase() === JSON.stringify(b).toLowerCase();
      const proofs = await Promise.all(q.known.map(async (l) => (await ask(() => p.rpc.getLogs({ address: l[4], topics: [l[5][0]!] }, BigInt(l[0]), BigInt(l[0])))).map(slim).some((x) => same(x, l))));
      if (!proofs.length || proofs.includes(false)) continue;
      const theirs = (await pool(ranges, p.lanes, async ([a, b]) => onlyAsked(await ask(() => p.rpc.getLogs(q.filter, BigInt(a), BigInt(b))), q.filter, a, b))).flat().filter((l) => !l.removed).map(slim);
      const mine = q.mine.filter((l) => q.gaps.some(([a, b]) => l[0] >= a && l[0] <= b));
      const tx = new Map([...mine, ...theirs].map((l) => [`log ${l[2]} of block ${l[0]}`, l[3]]));
      const differs = compareLists(mine, theirs, p.name).map((m) => ({ block: m.block, tx: tx.get(m.subject)!, only: m.rebuilt === "missing" ? p.name : (q.from ?? "the first provider"), not: m.rebuilt === "missing" ? (q.from ?? "the first provider") : p.name }));
      return { by: p.name, differs };
    } catch {
      // the next one
    }
  }
  return null;
}

export interface Period {
  holder: Addr;
  token: Addr;
  direction: "in" | "out";
  firstBlock: number;
  lastBlock: number;
}
export interface Known {
  checked: Pick<Checked, "from" | "to">[];
  /** every event we have, and the provider that returned the newest ones */
  logs: SlimLog[];
  from: string | null;
}
/** Where a check up to the block `last` begins: nothing happened before the access list existed, so nobody has to confirm that. */
const begin = (last: number) => (last < Number(CHAIN.aclDeployBlock) ? 0 : Number(CHAIN.aclDeployBlock));
const TRANSFERS = [TOPIC.TRANSFER_V1, TOPIC.TRANSFER_V2];
/** Every payment of the holder in this token and period, from a provider that did not supply the newest events. */
export async function confirmPayments(d: Period, k: Known, providers: Provider[]): Promise<Confirmation> {
  const gaps = gapsIn(k.checked, Math.max(d.firstBlock, begin(d.lastBlock)), d.lastBlock);
  if (!gaps.length) return { to: d.lastBlock, whole: true, by: null, differs: [] };
  const me = topic(low(d.holder));
  const mine = k.logs.filter((l) => l[4] === low(d.token) && (TRANSFERS as Hex[]).includes(l[5][0]!) && l[5][d.direction === "in" ? 2 : 1] === me);
  const r = await askSecond({ filter: { address: low(d.token), topics: d.direction === "in" ? [TRANSFERS, null, me] : [TRANSFERS, me] }, gaps, mine, from: k.from, known: knownIn(k.logs, gaps) }, providers);
  const to = !r ? gaps[0]![0] - 1 : r.differs.length ? Math.min(...r.differs.map((x) => x.block)) - 1 : d.lastBlock;
  return { to: Math.max(to, d.firstBlock - 1), whole: !!r && !r.differs.length, by: r?.by ?? null, differs: r?.differs ?? [] };
}
const DELEGATIONS = [TOPIC.DELEGATED, TOPIC.REVOKED];
/**
 * Who made this auditor its delegate, up to the block `last`. A permission that has ended is in no answer about the chain's
 * present state, so one provider alone could leave it out, and the auditor would seem never to have read anything (P7-F).
 */
export async function confirmDelegations(auditor: Addr, last: number, k: Known, providers: Provider[]): Promise<Pick<Confirmation, "whole" | "differs">> {
  const gaps = gapsIn(k.checked, begin(last), last);
  if (!gaps.length) return { whole: true, differs: [] };
  const me = topic(low(auditor));
  const acl = low(CHAIN.acl);
  const mine = k.logs.filter((l) => l[4] === acl && (DELEGATIONS as Hex[]).includes(l[5][0]!) && l[5][2]?.toLowerCase() === me);
  const r = await askSecond({ filter: { address: acl, topics: [DELEGATIONS, null, me] }, gaps, mine, from: k.from, known: knownIn(k.logs, gaps) }, providers);
  return { whole: !!r && !r.differs.length, differs: r?.differs ?? [] };
}
/**
 * Can the auditor read each of these amounts, or can everybody? A payment may be left out of a total only then, so the
 * provider that reported the access must not be the only one who says so (P7-F). Access is for good: a later block is fine.
 */
export async function confirmReadable(amounts: Hex[], auditor: Addr, block: number, others: Pick<Provider, "rpc">[]): Promise<boolean> {
  if (!amounts.length) return true;
  const views = amounts.flatMap((h) => [
    { to: low(CHAIN.acl), abi: ACL_ABI, functionName: "persistAllowed", args: [h, auditor] },
    { to: low(CHAIN.acl), abi: ACL_ABI, functionName: "isAllowedForDecryption", args: [h] },
  ]);
  for (const { rpc } of others) {
    try {
      const at = BigInt(Math.max(block, Number(await rpc.blockNumber("finalized"))));
      const answers: unknown[] = [];
      for (let i = 0; i < views.length; i += 150) answers.push(...(await multicall(rpc, views.slice(i, i + 150), at)));
      if (answers.some((x) => typeof x !== "boolean")) continue;
      return amounts.every((_, i) => answers[2 * i] === true || answers[2 * i + 1] === true);
    } catch {
      // the next one
    }
  }
  return false;
}
/** The access list has events all the time. The first and the last one of each gap, or the last ones before it. */
export function knownIn(logs: SlimLog[], gaps: Range[]): SlimLog[] {
  const acl = logs.filter((l) => l[4] === low(CHAIN.acl));
  return [...new Set(gaps.flatMap(([a, b]) => {
    const inside = acl.filter((l) => l[0] >= a && l[0] <= b);
    return inside.length ? [inside[0]!, inside.at(-1)!] : acl.filter((l) => l[0] < a).slice(-1);
  }))];
}
