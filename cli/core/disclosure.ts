import { decodeEventLog, hexToString } from "viem";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";
import type { Confirmation } from "./confirm.js";
import { before, low, type Addr, type Pos } from "./events.js";
import { ownValues, show, until, tokensOfValue } from "./exposure.js";
import type { DelegationPeriod, State, Transfer } from "./reducer.js";
import type { Meta } from "./tape.js";

type At = { block: number; tx: Hex };
/** One disclosure, as the contract's own events describe it. */
export interface Disclosure {
  id: string;
  contract: Addr;
  holder: Addr;
  auditor: Addr;
  token: Addr;
  direction: "in" | "out";
  firstBlock: number;
  lastBlock: number;
  /** public text chosen by the holder: untrusted */
  label: string;
  amounts: Hex[];
  total: Hex | null;
  opened: At;
  batches: (At & { amounts: number })[];
  closed: At | null;
  cancelled: At | null;
}

/** The contract stores 32 bytes, and the auditor's page shows plain letters only. Nothing may be lost without a word. */
export function labelProblem(label: string): string | null {
  if (/[^\x20-\x7e]/.test(label)) return "The label can hold the letters A to Z, numbers and common signs only.";
  return label.length > 32 ? "The label is too long. It can hold 32 letters or numbers." : null;
}
const cleanLabel = (b: Hex) => hexToString(b, { size: 32 }).replace(/[^\x20-\x7e]/g, "");

export function readDisclosure(logs: SlimLog[], contract: string, id: bigint): Disclosure | null {
  let d: Disclosure | null = null;
  for (const l of logs) {
    if (l[4] !== low(contract)) continue;
    const e = decodeEventLog({ abi: DISCLOSURE_ABI, topics: l[5] as [Hex, ...Hex[]], data: l[6], strict: true });
    if (e.args.id !== id) continue;
    const at = { block: l[0], tx: l[3] };
    if (e.eventName === "Opened") {
      const { holder, auditor, token, direction, firstBlock, lastBlock, label } = e.args;
      d = { id: String(id), contract: low(contract), holder: low(holder), auditor: low(auditor), token: low(token), direction: direction === 0 ? "in" : "out", firstBlock: Number(firstBlock), lastBlock: Number(lastBlock), label: cleanLabel(label), amounts: [], total: null, opened: at, batches: [], closed: null, cancelled: null };
    } else if (!d) throw new Error(`disclosure ${id} has events before it was opened`);
    else if (e.eventName === "Added") {
      d.amounts.push(...e.args.amounts.map(low));
      d.batches.push({ ...at, amounts: e.args.amounts.length });
    } else if (e.eventName === "Cancelled") d.cancelled = at;
    else {
      d.total = low(e.args.total);
      d.closed = at;
    }
  }
  return d;
}

const NONE: Addr = `0x${"0".repeat(40)}`;
const ANY = low(WILDCARD);
export interface Listed extends At {
  amount: Hex;
  from: Addr;
  to: Addr;
}
/** What a verdict rests on besides the event list. A caller that does not know has to say so. */
export interface Sure {
  /** did two providers report the same payments of the holder (P6-A2)? */
  payments: Confirmation;
  /** did two providers report the same events of this total? */
  total: Pick<Confirmation, "whole" | "differs">;
  /** is the token in Zama's own list (P6-A3)? null: the list could not be read */
  listed: boolean | null;
  /** did a second provider say that the auditor can read every payment that was left out? Not said: nobody was asked (P7-F) */
  apart?: boolean;
  /** did two providers report the same delegations to this auditor? One alone could leave out a permission that has ended */
  delegations?: Pick<Confirmation, "whole" | "differs"> & { /** the second one has not answered yet */ asking?: boolean };
}
export interface DisclosureCheck {
  /** COMPLETE needs two providers that report the same payments. NOT CONFIRMED: nothing is known to be wrong, but nobody can say that it is complete */
  result: "COMPLETE" | "NOT CONFIRMED" | "NOT COMPLETE" | "NOT CLOSED" | "CANCELLED";
  confirmed: Sure["payments"];
  /** two providers returned different events of the payments or of this total */
  disagree: boolean;
  differs: Confirmation["differs"];
  /** why the token may not be what its name says. null: it is in Zama's list */
  token: TokenDoubt | null;
  payments: number;
  missing: (Listed & { reason: string })[];
  /** payments that are not in the total because the auditor can read them by itself, for good. They are not missing */
  apart: Listed[];
  /** did a second provider say so? Without it, a payment that was left out by mistake or on purpose would look excused */
  apartConfirmed: boolean;
  extra: { amount: Hex; reason: string }[];
  /** new tokens made for the holder, or its tokens destroyed: not payments, so never missing. In a total they are extra (P7-F) */
  mintsAndBurns: (Listed & { included: boolean })[];
  /** ways in which the auditor can see, or could have seen, more than the total */
  warnings: string[];
  /** the payments in this total that the auditor can know, or could have read before */
  known: Hex[];
  /** what the auditor can read that this total does not contain */
  elsewhere: string[];
  /** what only one provider said. It changes no verdict */
  unsure: string[];
  conclusion: string;
}

/** Every transfer of the token on the disclosure's side and in its blocks, and which of them are payments. */
export function transfersOf(s: State, d: Pick<Disclosure, "holder" | "token" | "direction" | "firstBlock" | "lastBlock">) {
  const all = (s.transfers.get(d.holder) ?? []).filter((t) => t.token === d.token && (d.direction === "in" ? t.to : t.from) === d.holder && t.pos.block >= d.firstBlock && t.pos.block <= d.lastBlock);
  const isPayment = (t: Transfer) => t.from !== NONE && t.to !== NONE;
  return { payments: all.filter(isPayment), mintsAndBurns: all.filter((t) => !isPayment(t)) };
}

/**
 * Payments that the auditor can read by itself, now and for good: it was given access directly, or the amount is public.
 * The contract refuses them, because they could be subtracted. Anybody can cause this with an empty payment, so they are
 * told apart: they neither block a total nor make it incomplete (P6-C1).
 */
export function splitReadable(s: State, auditor: Addr, all: Transfer[]): { payments: Transfer[]; apart: Transfer[] } {
  const open = (t: Transfer) => s.public.has(t.amount) || !!s.grants.get(t.amount)?.has(auditor);
  return { payments: all.filter((t) => !open(t)), apart: all.filter(open) };
}

export interface TokenDoubt {
  listed: false | null;
  /** one of the tokens that this project deployed itself */
  ours: boolean;
  short: string;
  long: string;
}
/** Any contract can call itself cUSDCMock. Zama's list says which token is meant, so without it the address has to be compared. */
export function tokenDoubt(token: Addr, listed: boolean | null): TokenDoubt | null {
  if (listed) return null;
  const ours = CHAIN.demoTokens.some((t) => t === low(token));
  return {
    listed,
    ours,
    short: listed === null ? "we could not look up the token in Zama's list" : "the token is not in Zama's list",
    long: `${listed === null ? `Zama's list of tokens could not be read, so we cannot tell whether ${show(token)} is the token that its name says.` : `The token ${show(token)} is not in Zama's list. Anyone can make a token with any name, so its name proves nothing.`} ${ours ? "It is a demo token that the makers of Heimdall deployed. It is worth nothing." : "Compare the address with the one of the token you expect."}`,
  };
}

/** A wrapper can make new tokens for anybody, so a customer can pay with them. */
export const MINTS = "Somebody else can also pay the holder by making new tokens for it, and be paid by having them destroyed, so look at them.";
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const listed = (t: Transfer): Listed => ({ amount: t.amount, from: show(t.from), to: show(t.to), block: t.pos.block, tx: t.pos.hash });

/** The payments that a total may leave out, because the auditor can read them anyway. The caller asks a second provider about them. */
export function leftOut(s: State, d: Pick<Disclosure, "holder" | "auditor" | "token" | "direction" | "firstBlock" | "lastBlock" | "amounts">): Transfer[] {
  const included = new Set(d.amounts);
  return splitReadable(s, d.auditor, transfersOf(s, d).payments).apart.filter((t) => !included.has(t.amount));
}
/**
 * Totals that another account gave the same auditor, and that share payments with this one. Both sides of a payment can
 * disclose it, and the contract cannot refuse that: the other side could then block every total. The auditor can subtract
 * one total from the other. Two totals of the very same payments tell nothing new.
 */
export function sharedWith(all: Disclosure[], d: Pick<Disclosure, "holder" | "auditor" | "amounts">): string | null {
  const here = new Set(d.amounts);
  const both = all
    .filter((x) => x.holder !== d.holder && x.auditor === d.auditor && x.closed && !x.cancelled)
    .map((x) => ({ x, n: x.amounts.filter((a) => here.has(a)).length }))
    .filter(({ x, n }) => n > 0 && !(n === here.size && n === x.amounts.length));
  if (!both.length) return null;
  const { x, n } = both[0]!;
  return `${show(x.holder)} gave this auditor a total too (number ${x.id}), and ${plural(n, "payment")} ${n === 1 ? "is" : "are"} in both. The auditor can subtract one from the other, which can show a single payment.`;
}
/** Money that never left the holder. Nobody else sent or got it, but it makes a total larger. */
export const toItself = (payments: Transfer[]): string | null => {
  const n = payments.filter((t) => t.from === t.to).length;
  return n ? `${plural(n, "payment")} in this total ${n === 1 ? "is" : "are"} from the holder to itself, so ${n === 1 ? "it is" : "they are"} no income and no expense.` : null;
};

/**
 * Compare a disclosure with the chain's history. Pure: the state holds every event up to `timestamp`. It says nothing
 * about other wallets the holder may have.
 */
export function checkDisclosure(s: State, d: Disclosure, timestamp: number, meta: Meta, sure: Sure, over: ExpiryBlocks = new Map(), others: Disclosure[] = []): DisclosureCheck {
  const symbol = meta.tokens[d.token]?.symbol || show(d.token);
  const token = tokenDoubt(d.token, sure.listed);
  const { own } = ownValues(s, d.holder, new Set(meta.contracts));
  const { payments: everyPayment, mintsAndBurns } = transfersOf(s, d);
  const included = new Set(d.amounts);
  const apart = leftOut(s, d);
  const payments = everyPayment.filter((t) => !apart.includes(t));
  const times = new Map<Hex, number>();
  for (const t of payments) times.set(t.amount, (times.get(t.amount) ?? 0) + 1);

  const missing: DisclosureCheck["missing"] = [];
  const counted = new Set<Hex>();
  for (const t of payments) {
    if (!included.has(t.amount)) missing.push({ ...listed(t), reason: own.get(t.amount)?.token === d.token ? "not in the disclosure" : "not in the disclosure, and the token never let the holder read it" });
    else if (!counted.has(t.amount)) counted.add(t.amount);
    else missing.push({ ...listed(t), reason: `the same encrypted amount was paid ${times.get(t.amount)} times, and the total holds it once` });
  }

  const wanted = new Set(payments.map((t) => t.amount));
  const special = mintsAndBurns.map((t) => ({ ...listed(t), included: included.has(t.amount) && !wanted.has(t.amount) }));
  const minted = new Set(special.filter((x) => x.included).map((x) => x.amount));
  const extras = d.amounts.filter((a) => !wanted.has(a));
  const otherTransfers = new Map<Hex, Transfer[]>();
  if (extras.length) {
    const want = new Set(extras);
    for (const list of s.transfers.values()) for (const t of list) if (t.token === d.token && want.has(t.amount)) otherTransfers.set(t.amount, [...(otherTransfers.get(t.amount) ?? []), t]);
  }
  const extra = extras.map((amount) => {
    const ts = otherTransfers.get(amount) ?? [];
    const mine = ts.filter((t) => t.from === d.holder || t.to === d.holder);
    const side = mine.filter((t) => (d.direction === "in" ? t.to : t.from) === d.holder);
    const reason = minted.has(amount)
      ? "new tokens made for the holder, or its tokens destroyed: not a payment"
      : side.length
      ? `a payment outside the period, in block ${side[0]!.pos.block}`
      : mine.length
        ? `a payment in the other direction (${d.direction === "in" ? "out" : "in"})`
        : ts.length
          ? "a payment between other accounts"
          : own.get(amount)?.type === "balances"
            ? "a balance, not a payment"
            : `not the amount of any ${symbol} transfer of this holder`;
    return { amount, reason };
  });

  const knows = auditorKnows(s, d, timestamp, meta, over);
  const { known, elsewhere } = knows;
  const warnings = [...knows.warnings, toItself(payments.filter((t) => included.has(t.amount))), sharedWith(others, d)].filter((x) => x !== null);
  const differs = [...sure.payments.differs, ...sure.total.differs, ...(sure.delegations?.differs ?? [])];
  const apartConfirmed = !apart.length || !!sure.apart;
  const unsure = sure.delegations && !sure.delegations.whole && !differs.length ? [sure.delegations.asking ? "Asking another provider about the newest permissions of this auditor…" : "Only one provider reported the newest permissions of this auditor."] : [];
  const wrong = missing.length || extra.length;
  const result = d.cancelled ? "CANCELLED" : !d.closed ? "NOT CLOSED" : differs.length ? "NOT CONFIRMED" : wrong ? "NOT COMPLETE" : !sure.payments.whole || !sure.total.whole || !apartConfirmed ? "NOT CONFIRMED" : "COMPLETE";
  const named = token ? `a token that calls itself ${JSON.stringify(symbol)} (${show(d.token)})` : symbol;
  const scope = `${d.direction === "in" ? "to" : "from"} ${show(d.holder)} in ${named}, blocks ${d.firstBlock} to ${d.lastBlock}`;
  const upTo = sure.payments.whole ? "" : `Payments are confirmed up to block ${sure.payments.to}. After that only one provider reported them.`;
  const conclusion = [
    result === "COMPLETE"
      ? `COMPLETE${token ? `, but ${token.short}` : ""}: the total holds all ${plural(payments.length, "payment")} ${scope}${apart.length ? " that the auditor cannot read directly" : ""}, and nothing else.`
      : result === "NOT CONFIRMED"
        ? `NOT CONFIRMED: ${differs.length ? `${differs[0]!.only} reports ${sure.payments.differs.length ? "a payment" : sure.total.differs.length ? "an event of this total" : "a permission of this auditor"} in block ${differs[0]!.block} that ${differs[0]!.not} does not, or not the same (transaction ${differs[0]!.tx}).` : sure.payments.whole && !sure.total.whole ? "Only one provider reported the events of this total." : sure.payments.whole ? `only one provider says that the auditor can read the ${plural(apart.length, "payment")} that ${apart.length === 1 ? "is" : "are"} not in the total.` : `the ${plural(payments.length, "payment")} that we know ${scope} are in the total, but nobody could confirm that there are no others.`} ${upTo}`.trim()
      : result === "CANCELLED"
        ? `CANCELLED in block ${d.cancelled!.block}: the auditor never got a total, and never will from this disclosure.`
      : result === "NOT CLOSED"
        ? `NOT CLOSED: the auditor has no total yet. ${plural(d.amounts.length, "amount")} added so far, for payments ${scope}.`
        : `NOT COMPLETE: ${[missing.length ? `${plural(missing.length, "payment")} missing` : "", extra.length ? `${plural(extra.length, "amount")} that should not be there` : ""].filter(Boolean).join(", ")}, for payments ${scope}.`,
    result === "NOT COMPLETE" ? upTo : "",
    token?.long ?? "",
    apart.length ? `${plural(apart.length, "more payment")} in the period ${apart.length === 1 ? "is" : "are"} not in the total, because the auditor can read ${apart.length === 1 ? "it" : "them"} directly.` : "",
    special.length ? `${plural(special.length, "mint or burn", "mints and burns")} in the period, listed separately${special.some((x) => x.included) ? ` (${special.filter((x) => x.included).length} in the total)` : ""}. ${MINTS}` : "",
    ...unsure,
    warnings.length ? `Warning: ${warnings.join(" ")}` : "",
    "This cannot show whether the holder has other wallets.",
  ].filter(Boolean).join(" ");
  return { result, confirmed: sure.payments, disagree: differs.length > 0, differs, token, payments: payments.length, missing, apart: apart.map(listed), apartConfirmed, extra, mintsAndBurns: special, warnings, known, elsewhere, unsure, conclusion };
}

/**
 * For a delegation that ended by expiry, the first block in which it was over. Events carry no time, so the caller looks
 * these blocks up (`expiriesToDate` says which) and this module stays pure.
 */
export type ExpiryBlocks = ReadonlyMap<bigint, number>;

/**
 * Can this delegation open any value of the holder at all, or the amount of one of its payments? A token may open that to the
 * other side only. Its delegator, and the contract that it names, must have access
 * to one. Anybody can make the auditor its delegate, and an auditor has other clients: those do not matter here (P7-F).
 */
const opensSome = (s: State, holder: Addr, p: DelegationPeriod): boolean => [...(s.handlesOf.get(holder) ?? []), ...(s.transfers.get(holder) ?? []).map((t) => t.amount)].some((h) => reads(s, h, p));
const reads = (s: State, h: Hex, p: DelegationPeriod): boolean => !!s.grants.get(h)?.has(p.delegator) && (p.contract === ANY || s.grants.get(h)!.has(p.contract));
/** The expiries for which the exact block matters: those that ended a delegation which could open a value of the holder. */
export function expiriesToDate(s: State, d: Pick<Disclosure, "holder" | "auditor">, timestamp: number): bigint[] {
  const ended = (s.delegationPeriods.get(d.auditor) ?? []).filter((p) => p.expiry <= BigInt(timestamp));
  return [...new Set(ended.filter((p) => opensSome(s, d.holder, p)).map((p) => p.expiry))];
}

interface Way {
  handles: Hex[];
  now: boolean;
  /** "can read N of the M payments in this total" + how */
  how: string;
}

/** Every way in which the auditor can read, or could have read, the holder's amounts and balances of this token. */
function waysToRead(s: State, d: Pick<Disclosure, "holder" | "auditor">, mine: Hex[], timestamp: number, over: ExpiryBlocks): Way[] {
  const ways: Way[] = [{ now: true, how: "directly, which cannot be undone", handles: mine.filter((h) => s.grants.get(h)?.has(d.auditor)) }];
  for (const p of s.delegationPeriods.get(d.auditor) ?? []) {
    if (!mine.some((h) => reads(s, h, p))) continue;
    const expired = p.expiry <= BigInt(timestamp);
    const end = over.get(p.expiry);
    if (expired && end === undefined) throw new Error(`the block in which the delegation of ${show(p.delegator)} expired is not known`);
    // Open to the delegate from the moment both the delegator and the named contract have access, for as long as the
    // delegation lasts. When it began does not matter: it also opens everything that came before it.
    const inTime = (x: Pos) => (!p.to || before(x, p.to) < 0) && (!expired || x.block < end!);
    // A delegation for one contract works on the values that contract can read too (ADR-004).
    const handles = mine.filter((h) => {
      const g = s.grants.get(h);
      const needed = [g?.get(p.delegator), ...(p.contract === ANY ? [] : [g?.get(p.contract)])];
      return needed.every((x) => x && inTime(x.pos));
    });
    const who = p.delegator === d.holder ? "the holder's delegate" : `the delegate of ${show(p.delegator)}`;
    if (!p.to && !expired) ways.push({ now: true, how: `as ${who} (${until(p.expiry) === "no expiry" ? "no expiry" : `until ${until(p.expiry)}`})`, handles });
    else ways.push({ now: false, how: `while it was ${who}, until ${endOf(p, expired, end)}`, handles });
  }
  return ways.filter((w) => w.handles.length);
}
const endOf = (p: DelegationPeriod, expired: boolean, end: number | undefined) => (p.to && (!expired || p.to.block < end!) ? `block ${p.to.block}` : until(p.expiry));

/** What the auditor knows beside the total: payments it can read, could have read, or can work out from two balances. */
export function auditorKnows(s: State, d: Pick<Disclosure, "holder" | "auditor" | "token" | "amounts">, timestamp: number, meta: Meta, over: ExpiryBlocks) {
  const { own } = ownValues(s, d.holder, new Set(meta.contracts));
  const included = new Set(d.amounts);
  // The payments of this total always count, whatever else their value is. If several contracts claim a value, this token
  // is one of them: what another one says must not hide that the auditor can read it (P7-F).
  const mine = [...new Set([...d.amounts.filter((h) => s.grants.has(h)), ...[...own].filter(([, o]) => tokensOfValue(o).includes(d.token) && o.type !== "appValues").map(([h]) => h)])];
  const known = new Set<Hex>();
  const readable = new Set<Hex>();
  const warnings: string[] = [];
  const elsewhere: string[] = [];
  const ofTotal = `${d.amounts.length} payment${d.amounts.length === 1 ? "" : "s"} in this total`;
  for (const w of waysToRead(s, d, mine, timestamp, over)) {
    for (const h of w.handles) readable.add(h);
    const inTotal = w.handles.filter((h) => included.has(h));
    for (const h of inTotal) known.add(h);
    if (inTotal.length) warnings.push(w.now ? `The auditor can read ${inTotal.length} of the ${ofTotal} ${w.how}.` : `The auditor could read ${inTotal.length} of the ${ofTotal} ${w.how}. It may still know ${inTotal.length === 1 ? "it" : "them"}.`);
    const rest = w.handles.length - inTotal.length;
    if (rest) elsewhere.push(`The auditor ${w.now ? "can" : "could"} read ${plural(rest, "other amount or balance", "other amounts and balances")} of the holder ${w.how}.`);
  }
  // Two balances give away what came in or went out between them. If that is some of the payments, but not all of them,
  // the total then gives away the rest.
  const inTx = (x: Pos, y: Pos) => x.block - y.block || x.tx - y.tx;
  const given = (h: Hex) => s.grants.get(h)!.get(d.holder)!.pos;
  const seen = (h: Hex) => readable.has(h) || s.public.has(h);
  const balances = mine.filter((h) => own.get(h)?.type === "balances" && seen(h)).map(given).sort(before);
  // Payments that the auditor can read anyway change nothing: it can take them out of the difference by itself.
  const payments = mine.filter((h) => s.grants.get(h)!.has(d.holder) && (included.has(h) || (own.get(h)?.type === "amounts" && !seen(h))));
  const between = balances.slice(1).flatMap((to, k) => {
    // The balance made in a payment's own transaction already contains it.
    const all = payments.filter((h) => inTx(given(h), balances[k]!) > 0 && inTx(given(h), to) <= 0);
    const inside = all.filter((h) => included.has(h));
    // Exactly the payments of the total: the difference is the total. With fewer, the total gives away the rest. With
    // others among them, the total gives away the others.
    return inside.length < included.size || inside.length < all.length ? inside : [];
  });
  const fresh = between.filter((h) => !known.has(h));
  if (fresh.length) warnings.push(`The auditor can read balances from before and after ${fresh.length} of the ${ofTotal}, and the difference shows what came in or went out between them.`);
  for (const h of fresh) known.add(h);
  const open = d.amounts.filter((h) => s.public.has(h));
  if (open.length) warnings.push(`${plural(open.length, "payment")} in this total ${open.length === 1 ? "is" : "are"} public.`);
  for (const h of open) known.add(h);
  return { warnings: [...new Set(warnings)], known: d.amounts.filter((h) => known.has(h)), elsewhere: [...new Set(elsewhere)] };
}
