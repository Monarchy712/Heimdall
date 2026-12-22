import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { decodeEventLog } from "viem";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import { auditorKnows, readDisclosure, transfersOf, type Disclosure, type ExpiryBlocks } from "./disclosure.js";
import { low, type Addr } from "./events.js";
import type { State, Transfer } from "./reducer.js";
import type { Meta } from "./tape.js";

/** Which payments a total may contain (P5-E3). The command line and the page use this one function. */
export interface Wanted {
  holder: Addr;
  auditor: Addr;
  token: Addr;
  direction: "in" | "out";
  /** first and last block, both included */
  from: number;
  to: number;
}
export interface Choice {
  payments: Transfer[];
  /** each encrypted amount once, in the order of the payments */
  amounts: Hex[];
  mintsAndBurns: number;
  knows: ReturnType<typeof auditorKnows>;
  /** amounts that this auditor already got in an earlier total */
  used: { amount: Hex; id: string }[];
  /** why this period cannot be disclosed. null: it can */
  problem: { code: "yourself" | "delegate" | "too few" | "known" | "used" | "not readable" | "repeated"; text: string } | null;
  /** the end of the same period, from the first payment that the auditor cannot know */
  since: { from: number; to: number; payments: number } | null;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Everything of `used` is by amount: two totals that share a payment can be subtracted from each other. */
export function choose(s: State, w: Wanted, timestamp: number, meta: Meta, used: ReadonlyMap<Hex, string> = new Map(), over: ExpiryBlocks = new Map()): Choice {
  const look = (from: number) => {
    const { payments, mintsAndBurns } = transfersOf(s, { ...w, firstBlock: from, lastBlock: w.to });
    const amounts = [...new Set(payments.map((t) => t.amount))];
    const knows = auditorKnows(s, { ...w, amounts }, timestamp, meta, over);
    const again = amounts.filter((a) => used.has(a));
    const unreadable = amounts.filter((a) => !s.grants.get(a)?.has(w.holder));
    const repeated = payments.length - amounts.length;
    const bad = new Set([...knows.known, ...again, ...unreadable]);
    return { payments, mintsAndBurns: mintsAndBurns.length, amounts, knows, again, unreadable, repeated, bad };
  };
  const all = look(w.from);
  // Delegations that the contract itself refuses, whether there are payments or not.
  const active = [
    [w.holder, w.token],
    ...CHAIN.disclosureContracts.map((c) => [w.holder, c]),
    [w.holder, WILDCARD],
    ...CHAIN.disclosureContracts.map((c) => [w.token, c]),
    [w.token, WILDCARD],
  ].some(([delegator, contract]) => (s.delegationPeriods.get(w.auditor) ?? []).some((p) => !p.to && p.expiry > BigInt(timestamp) && p.delegator === low(delegator!) && p.contract === low(contract!)));

  let problem: Choice["problem"] = null;
  if (w.auditor === w.holder) problem = { code: "yourself", text: "The auditor is the holder. You can read your own payments already." };
  else if (active) problem = { code: "delegate", text: "This auditor is a delegate right now and can read every payment. End that permission first, then disclose the payments that come after it." };
  else if (all.amounts.length < 2) problem = { code: "too few", text: `${all.amounts.length ? "There is only 1 payment" : "There is no payment"} in this period. A total needs at least 2, or it would show the payment itself.` };
  else if (all.unreadable.length) problem = { code: "not readable", text: `The token never let the holder read ${count(all.unreadable.length, "payment")} in this period, so ${all.unreadable.length === 1 ? "it" : "they"} cannot be in a total.` };
  else if (all.knows.known.length) problem = { code: "known", text: `${all.knows.warnings.join(" ")} Whoever knows some of the payments can subtract them from the total.` };
  else if (all.again.length) problem = { code: "used", text: `${count(all.again.length, "payment")} in this period ${all.again.length === 1 ? "is" : "are"} already in an earlier total for this auditor (disclosure ${[...new Set(all.again.map((a) => used.get(a)))].join(", ")}). Two totals that share a payment can be subtracted from each other.` };
  else if (all.repeated) problem = { code: "repeated", text: "The same encrypted amount was paid more than once in this period. A total can hold it only once, so it would be wrong." };

  // Move the start behind the last payment that cannot be in the total, until none is left.
  let since: Choice["since"] = null;
  if (problem && ["known", "used", "not readable"].includes(problem.code)) {
    let [from, now] = [w.from, all];
    while (now.bad.size) {
      from = Math.max(...now.payments.filter((t) => now.bad.has(t.amount)).map((t) => t.pos.block)) + 1;
      now = look(from);
    }
    if (now.amounts.length >= 2 && !now.repeated) since = { from, to: w.to, payments: now.amounts.length };
  }
  return { payments: all.payments, amounts: all.amounts, mintsAndBurns: all.mintsAndBurns, knows: all.knows, used: all.again.map((amount) => ({ amount, id: used.get(amount)! })), problem, since };
}

/** Every disclosure in a list of events, of every version of the contract. */
export function disclosuresIn(logs: SlimLog[]): Disclosure[] {
  const known = new Set(CHAIN.disclosureContracts.map(low));
  const ids = new Map<string, [string, bigint]>();
  for (const l of logs) {
    if (!known.has(low(l[4]))) continue;
    const e = decodeEventLog({ abi: DISCLOSURE_ABI, topics: l[5] as [Hex, ...Hex[]], data: l[6], strict: true });
    if (e.eventName === "Opened") ids.set(`${l[4]}|${e.args.id}`, [l[4], e.args.id]);
  }
  return [...ids.values()].map(([contract, id]) => readDisclosure(logs, contract, id)!);
}
/** What this auditor already got from this holder, by amount. A cancelled disclosure gave nothing to anyone. */
export const usedFor = (all: Disclosure[], holder: Addr, auditor: Addr): Map<Hex, string> => new Map(all.filter((d) => d.holder === holder && d.auditor === auditor && !d.cancelled).flatMap((d) => d.amounts.map((a) => [a, d.id] as const)));

/**
 * For each time, the first block with that time or a later one. Events carry no time, so this reads the blocks' own.
 * `width`: how many blocks to ask about at once. A page asks for 15 in one request, and is done in 7 rounds.
 */
export async function blocksAt(times: bigint[], timeOf: (block: number) => Promise<number>, first: number, last: number, width = 1): Promise<Map<bigint, number>> {
  const out = new Map<bigint, number>();
  for (const t of times) {
    let [lo, hi] = [first - 1, last]; // before `lo` is too early, `hi` is not
    if (BigInt(await timeOf(hi)) < t) throw new Error(`block ${last} is older than the time ${t}`);
    while (hi - lo > 1) {
      const n = Math.min(width, hi - lo - 1);
      const at = Array.from({ length: n }, (_, i) => lo + Math.floor(((hi - lo) * (i + 1)) / (n + 1)));
      const late = (await Promise.all(at.map(timeOf))).findIndex((x) => BigInt(x) >= t);
      [lo, hi] = late < 0 ? [at[n - 1]!, hi] : [late ? at[late - 1]! : lo, at[late]!];
    }
    out.set(t, hi);
  }
  return out;
}
