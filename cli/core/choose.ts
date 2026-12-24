import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { decodeEventLog } from "viem";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import { auditorKnows, readDisclosure, splitReadable, transfersOf, type Disclosure, type ExpiryBlocks } from "./disclosure.js";
import { low, type Addr } from "./events.js";
import { show } from "./exposure.js";
import { givenBy, type State, type Transfer } from "./reducer.js";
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
  /** payments that the auditor can read by itself, for good. They stay out of the total, which then tells nothing about them */
  apart: Transfer[];
  knows: ReturnType<typeof auditorKnows>;
  /** amounts that this auditor already got in an earlier total */
  used: { amount: Hex; id: string }[];
  /** why this period cannot be disclosed. null: it can */
  problem: { code: "nobody" | "yourself" | "delegate" | "reader of the token" | "another delegate" | "too few" | "known" | "used" | "not readable" | "foreign" | "repeated"; text: string } | null;
  /** the end of the same period, from the first payment that the auditor cannot know */
  since: { from: number; to: number; payments: number } | null;
}

/** These concern single payments, so a later first day can leave them out. */
export const MOVABLE: string[] = ["known", "used", "not readable", "foreign", "repeated"];
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Everything of `used` is by amount: two totals that share a payment can be subtracted from each other. */
export function choose(s: State, w: Wanted, timestamp: number, meta: Meta, used: ReadonlyMap<Hex, string> = new Map(), over: ExpiryBlocks = new Map()): Choice {
  const now = (p: { to: unknown; expiry: bigint }) => !p.to && p.expiry > BigInt(timestamp);
  const ours: string[] = CHAIN.disclosureContracts.map(low);
  const delegators = (s.delegationPeriods.get(w.auditor) ?? []).filter((p) => now(p) && ours.includes(p.contract)).map((p) => p.delegator);
  const look = (from: number) => {
    const t = transfersOf(s, { ...w, firstBlock: from, lastBlock: w.to });
    const { payments, apart } = splitReadable(s, w.auditor, t.payments);
    const { mintsAndBurns } = t;
    const amounts = [...new Set(payments.map((t) => t.amount))];
    const knows = auditorKnows(s, { ...w, amounts }, timestamp, meta, over);
    // The other side of a payment may have made the auditor its delegate for this contract. That opens nothing yet: it does
    // as soon as the contract may use the payment.
    const soon = amounts.filter((a) => delegators.some((d) => s.grants.get(a)?.has(d)));
    const again = amounts.filter((a) => used.has(a));
    const unreadable = amounts.filter((a) => !s.grants.get(a)?.has(w.holder));
    // A token's event can name any value, also a payment of another token. Only its own access list entry shows that the
    // amount is its own (ADR-009, P6-C3).
    const foreign = amounts.filter((a) => !unreadable.includes(a) && !givenBy(s.grants.get(a)!.get(w.holder), w.token));
    const repeated = amounts.filter((a) => payments.filter((t) => t.amount === a).length > 1);
    const bad = new Set([...knows.known, ...soon, ...again, ...unreadable, ...foreign, ...repeated]);
    return { payments, apart, mintsAndBurns: mintsAndBurns.length, amounts, knows, soon, again, unreadable, foreign, repeated, bad };
  };
  const all = look(w.from);
  // Delegations that the contract itself refuses, whether there are payments or not.
  const reader = (delegator: string, contracts: string[]) => (s.delegationPeriods.get(w.auditor) ?? []).some((p) => now(p) && p.delegator === low(delegator) && contracts.some((c) => low(c) === p.contract));
  const active = reader(w.holder, [w.token, ...CHAIN.disclosureContracts, WILDCARD]);
  const byToken = reader(w.token, [...CHAIN.disclosureContracts, WILDCARD]);

  // Once the contract may use a payment, whoever is the holder's delegate for the contract can read it, although the
  // contract itself passes nothing on. Somebody who is a delegate for the token reads the payments anyway.
  const delegateFor = (contracts: string[]) => [...s.delegationPeriods].filter(([, ps]) => ps.some((p) => now(p) && p.delegator === w.holder && contracts.includes(p.contract))).map(([a]) => a);
  const reads = delegateFor([w.token, low(WILDCARD)]);
  const others = delegateFor(ours).filter((a) => a !== w.auditor && !reads.includes(a));

  let problem: Choice["problem"] = null;
  if (/^0x0+$/.test(w.auditor)) problem = { code: "nobody", text: "This is the empty address. Nobody has a key for it, so nobody could read the total." };
  else if (w.auditor === w.holder) problem = { code: "yourself", text: "The auditor is the holder. You can read your own payments already." };
  else if (active) problem = { code: "delegate", text: "This auditor is a delegate right now and can read every payment. End that permission first, then disclose the payments that come after it." };
  else if (byToken) problem = { code: "reader of the token", text: "The contract of this token made this auditor its reader, so it can read every payment in this token already. You cannot end that: only the contract can." };
  else if (others.length) problem = { code: "another delegate", text: `${others.map(show).join(" and ")} ${others.length === 1 ? "is your delegate" : "are your delegates"} for Heimdall's own contract, and could read every payment that this contract may use. End ${others.length === 1 ? "that permission" : "those permissions"} first.` };
  else if (all.amounts.length < 2) problem = { code: "too few", text: `${all.amounts.length ? "There is only 1 payment" : "There is no payment"} in this period${all.apart.length ? " that the auditor cannot read already" : ""}. A total needs at least 2, or it would show the payment itself.` };
  else if (all.unreadable.length) problem = { code: "not readable", text: `The token never let the holder read ${count(all.unreadable.length, "payment")} in this period, so ${all.unreadable.length === 1 ? "it" : "they"} cannot be in a total.` };
  else if (all.foreign.length) problem = { code: "foreign", text: `Another contract, and not this token, let the holder read ${count(all.foreign.length, "payment")} in this period. A token can name an amount that belongs to something else, so Heimdall adds up only what the token itself opened.` };
  else if (all.again.length) problem = { code: "used", text: `${count(all.again.length, "payment")} in this period ${all.again.length === 1 ? "is" : "are"} already in an earlier total for this auditor (disclosure ${[...new Set(all.again.map((a) => used.get(a)))].join(", ")}). Two totals that share a payment can be subtracted from each other.` };
  else if (all.repeated.length) problem = { code: "repeated", text: "The same encrypted amount was paid more than once in this period. A total can hold it only once, so it would be wrong. A stranger can cause this with empty payments; docs/THREAT_MODEL.md says how to leave them out." };
  // Last, because only this one can be let through on purpose (--allow-known-payments). It must not hide another one.
  else if (all.knows.known.length) problem = { code: "known", text: `${all.knows.warnings.join(" ")} Whoever knows some of the payments can subtract them from the total.` };
  else if (all.soon.length) problem = { code: "known", text: `The other side of ${count(all.soon.length, "payment")} made this auditor its delegate for Heimdall's own contract. The auditor could read ${all.soon.length === 1 ? "it" : "them"} as soon as this contract may use ${all.soon.length === 1 ? "it" : "them"}, and subtract ${all.soon.length === 1 ? "it" : "them"} from the total.` };

  // Move the start behind the last payment that cannot be in the total, until none is left.
  let since: Choice["since"] = null;
  if (problem && MOVABLE.includes(problem.code)) {
    let [from, rest] = [w.from, all];
    while (rest.bad.size) {
      from = Math.max(...rest.payments.filter((t) => rest.bad.has(t.amount)).map((t) => t.pos.block)) + 1;
      rest = look(from);
    }
    if (rest.amounts.length >= 2) since = { from, to: w.to, payments: rest.amounts.length };
  }
  return { payments: all.payments, apart: all.apart, amounts: all.amounts, mintsAndBurns: all.mintsAndBurns, knows: all.knows, used: all.again.map((amount) => ({ amount, id: used.get(amount)! })), problem, since };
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
/**
 * What nobody can see on chain (ADR-019, 3): money that came in and was paid on is a new encrypted value with the same
 * number. If both are in totals for one auditor, the two can be compared. Equal amounts prove nothing, and different ones
 * neither (paid on in parts, or minus a fee), so Heimdall says this instead of comparing.
 */
export const PAID_ON = "This auditor already has a total from you. If the same money is in both, for example received and then paid on, the auditor can compare the totals and may learn a single payment. Heimdall cannot check this.";
/** Does this auditor have a finished total from this holder? Any token, direction and version of the contract. */
export const hasTotal = (all: Disclosure[], holder: Addr, auditor: Addr): boolean => all.some((d) => d.holder === holder && d.auditor === auditor && !!d.closed && !d.cancelled);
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
