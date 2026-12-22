import { decodeEventLog, hexToString } from "viem";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { WILDCARD } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";
import { low, type Addr } from "./events.js";
import { ownValues, show, until } from "./exposure.js";
import type { State, Transfer } from "./reducer.js";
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
      d = { id: String(id), contract: low(contract), holder: low(holder), auditor: low(auditor), token: low(token), direction: direction === 0 ? "in" : "out", firstBlock: Number(firstBlock), lastBlock: Number(lastBlock), label: cleanLabel(label), amounts: [], total: null, opened: at, batches: [], closed: null };
    } else if (!d) throw new Error(`disclosure ${id} has events before it was opened`);
    else if (e.eventName === "Added") {
      d.amounts.push(...e.args.amounts.map(low));
      d.batches.push({ ...at, amounts: e.args.amounts.length });
    } else {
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
export interface DisclosureCheck {
  result: "COMPLETE" | "NOT COMPLETE" | "NOT CLOSED";
  payments: number;
  missing: (Listed & { reason: string })[];
  extra: { amount: Hex; reason: string }[];
  /** new tokens made for the holder, or its tokens destroyed: not payments, so never counted as missing or extra */
  mintsAndBurns: (Listed & { included: boolean })[];
  /** ways in which the auditor can see more than the total */
  warnings: string[];
  conclusion: string;
}

/** Every transfer of the token on the disclosure's side and in its blocks, and which of them are payments. */
export function transfersOf(s: State, d: Pick<Disclosure, "holder" | "token" | "direction" | "firstBlock" | "lastBlock">) {
  const all = (s.transfers.get(d.holder) ?? []).filter((t) => t.token === d.token && (d.direction === "in" ? t.to : t.from) === d.holder && t.pos.block >= d.firstBlock && t.pos.block <= d.lastBlock);
  const isPayment = (t: Transfer) => t.from !== NONE && t.to !== NONE;
  return { payments: all.filter(isPayment), mintsAndBurns: all.filter((t) => !isPayment(t)) };
}

const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const listed = (t: Transfer): Listed => ({ amount: t.amount, from: show(t.from), to: show(t.to), block: t.pos.block, tx: t.pos.hash });

/**
 * Compare a disclosure with the chain's history. Pure: the state holds every event up to `timestamp`. It says nothing
 * about other wallets the holder may have.
 */
export function checkDisclosure(s: State, d: Disclosure, timestamp: number, meta: Meta): DisclosureCheck {
  const symbol = meta.tokens[d.token]?.symbol || show(d.token);
  const { own } = ownValues(s, d.holder, new Set(meta.contracts));
  const { payments, mintsAndBurns } = transfersOf(s, d);
  const included = new Set(d.amounts);
  const times = new Map<Hex, number>();
  for (const t of payments) times.set(t.amount, (times.get(t.amount) ?? 0) + 1);

  const missing: DisclosureCheck["missing"] = [];
  for (const t of payments) {
    if (!included.has(t.amount)) missing.push({ ...listed(t), reason: own.get(t.amount)?.token === d.token ? "not in the disclosure" : "not in the disclosure, and the token never let the holder read it" });
    else if (times.get(t.amount)! > 1) missing.push({ ...listed(t), reason: `the same encrypted amount was paid ${times.get(t.amount)} times, and the total holds it once` });
  }

  const wanted = new Set([...payments, ...mintsAndBurns].map((t) => t.amount));
  const extras = d.amounts.filter((a) => !wanted.has(a));
  const elsewhere = new Map<Hex, Transfer[]>();
  if (extras.length) {
    const want = new Set(extras);
    for (const list of s.transfers.values()) for (const t of list) if (t.token === d.token && want.has(t.amount)) elsewhere.set(t.amount, [...(elsewhere.get(t.amount) ?? []), t]);
  }
  const extra = extras.map((amount) => {
    const ts = elsewhere.get(amount) ?? [];
    const mine = ts.filter((t) => t.from === d.holder || t.to === d.holder);
    const side = mine.filter((t) => (d.direction === "in" ? t.to : t.from) === d.holder);
    const reason = side.length
      ? `a payment outside the period, in block ${side[0]!.pos.block}`
      : mine.length
        ? `a payment in the other direction (${d.direction === "in" ? "out" : "in"})`
        : ts.length
          ? "a payment between other accounts"
          : own.get(amount)?.type === "balances"
            ? "a balance, not a payment"
            : `not the amount of any ${symbol} transfer`;
    return { amount, reason };
  });

  const special = mintsAndBurns.map((t) => ({ ...listed(t), included: included.has(t.amount) }));
  const warnings = auditorAccess(s, d, timestamp, meta);
  const result = !d.closed ? "NOT CLOSED" : missing.length || extra.length ? "NOT COMPLETE" : "COMPLETE";
  const scope = `${d.direction === "in" ? "payments to" : "payments from"} ${show(d.holder)} in ${symbol}, blocks ${d.firstBlock} to ${d.lastBlock}`;
  const conclusion = [
    result === "COMPLETE"
      ? `COMPLETE: the total holds all ${plural(payments.length, "payment")}: ${scope}, and nothing else.`
      : result === "NOT CLOSED"
        ? `NOT CLOSED: the auditor has no total yet. ${plural(d.amounts.length, "amount")} added so far, for ${scope}.`
        : `NOT COMPLETE: ${[missing.length ? `${plural(missing.length, "payment")} missing` : "", extra.length ? `${plural(extra.length, "amount")} that should not be there` : ""].filter(Boolean).join(", ")}, for ${scope}.`,
    special.length ? `${plural(special.length, "mint or burn", "mints and burns")} in the period, listed separately${special.some((x) => x.included) ? ` (${special.filter((x) => x.included).length} in the total)` : ""}.` : "",
    warnings.length ? `Warning: ${warnings.join(" ")}` : "",
    "This cannot show whether the holder has other wallets.",
  ].filter(Boolean).join(" ");
  return { result, payments: payments.length, missing, extra, mintsAndBurns: special, warnings, conclusion };
}

/** What the auditor can read beside the total: directly, as somebody's delegate, or because it is public. */
function auditorAccess(s: State, d: Disclosure, timestamp: number, meta: Meta): string[] {
  const out: string[] = [];
  const { own } = ownValues(s, d.holder, new Set(meta.contracts));
  const mine = [...own].filter(([, o]) => o.token === d.token && o.type !== "appValues").map(([h]) => h);
  const included = new Set(d.amounts);
  const say = (hs: Hex[], how: string) => {
    if (!hs.length) return;
    const inTotal = hs.filter((h) => included.has(h)).length;
    out.push(`The auditor can also read ${plural(hs.length, "single amount or balance", "single amounts and balances")} of the holder ${how}${inTotal ? `, ${inTotal} of them in this total` : ""}.`);
  };
  say(mine.filter((h) => s.grants.get(h)?.has(d.auditor)), "directly, which cannot be undone");
  for (const x of s.delegations.values()) {
    if (x.delegate !== d.auditor) continue;
    // A delegation for one contract works on the values that contract can read too (ADR-004).
    const reach = mine.filter((h) => s.grants.get(h)?.has(x.delegator) && (x.contract === ANY || s.grants.get(h)!.has(x.contract)));
    const who = x.delegator === d.holder ? "the holder's delegate" : `the delegate of ${show(x.delegator)}`;
    if (x.expiry > BigInt(timestamp)) say(reach, `as ${who} (${until(x.expiry) === "no expiry" ? "no expiry" : `until ${until(x.expiry)}`})`);
    else if (reach.length && x.delegator === d.holder) out.push("The auditor was the holder's delegate before, so it may already know amounts from that time.");
  }
  const open = d.amounts.filter((h) => s.public.has(h)).length;
  if (open) out.push(`${plural(open, "amount")} in this total ${open === 1 ? "is" : "are"} public.`);
  return [...new Set(out)];
}
