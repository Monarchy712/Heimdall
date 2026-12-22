import { low, type Addr, type Ev } from "./events.js";
import type { Basis } from "./report.js";
import { ownValues } from "./exposure.js";
import type { State } from "./reducer.js";
import type { Meta } from "./tape.js";
import type { Labels } from "../lib/labels.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";

/**
 * One holder's part of the history: everything that the exposure map of this holder can depend on, and nothing else. The
 * web app loads this file instead of the whole history, and gets the same report with the same hash.
 *
 * Delegations are left out: they are the same for everyone, so they are one shared file (`delegationsOf`).
 */
export interface HolderFile {
  format: 2;
  holder: Addr;
  /** the whole saved history that this was cut from, not this file */
  asOf: Basis;
  meta: Meta;
  labels: Labels;
  logs: SlimLog[];
}

/** Where to find the events of one holder without reading the whole history again. Positions in `logs`, in chain order. */
export interface HistoryIndex {
  s: State;
  logs: SlimLog[];
  meta: Meta;
  contracts: ReadonlySet<Addr>;
  byHandle: Map<Hex, number[]>;
  transfers: Map<Addr, number[]>;
  /** operator events by holder, observer events by account */
  permissions: Map<Addr, number[]>;
  /** `token|to`, then the sender: the first payment that it sent there */
  firstSent: Map<string, Map<Addr, number>>;
  delegations: number[];
}
const push = <K>(m: Map<K, number[]>, k: K, i: number) => {
  const a = m.get(k);
  if (!a) m.set(k, [i]);
  else if (a.at(-1) !== i) a.push(i);
};

/** `logs[i]` must be the raw form of `events[i]`, and `s` the state after all of them. */
export function indexHistory(s: State, logs: SlimLog[], events: Iterable<Ev>, meta: Meta): HistoryIndex {
  const x: HistoryIndex = { s, logs, meta, contracts: new Set(meta.contracts), byHandle: new Map(), transfers: new Map(), permissions: new Map(), firstSent: new Map(), delegations: [] };
  let i = -1;
  for (const e of events) {
    i++;
    if (e.kind === "allow") push(x.byHandle, e.handle, i);
    else if (e.kind === "public") for (const h of e.handles) push(x.byHandle, h, i);
    else if (e.kind === "delegate" || e.kind === "revoke") x.delegations.push(i);
    else if (e.kind === "operator") push(x.permissions, e.holder, i);
    else if (e.kind === "observer") push(x.permissions, e.account, i);
    else if (e.kind === "transfer") {
      push(x.transfers, e.from, i);
      push(x.transfers, e.to, i);
      const key = `${e.token}|${e.to}`;
      const first = x.firstSent.get(key) ?? new Map<Addr, number>();
      if (!first.has(e.from)) x.firstSent.set(key, first.set(e.from, i));
    }
  }
  return x;
}

export const delegationsOf = (x: HistoryIndex): SlimLog[] => x.delegations.map((i) => x.logs[i]!);

/** Every address in some raw events: the emitters, and each topic or data word that starts with 12 zero bytes. */
export function addressesNamed(logs: SlimLog[]): Set<Addr> {
  const out = new Set<Addr>();
  const word = (w: string) => void (w.startsWith("0".repeat(24)) && out.add(`0x${w.slice(24)}`));
  for (const l of logs) {
    out.add(l[4]);
    for (const t of l[5]) word(low(t).slice(2));
    const d = low(l[6]).slice(2);
    for (let i = 0; i + 64 <= d.length; i += 64) word(d.slice(i, i + 64));
  }
  return out;
}

/** Up to this many senders are kept whole, so that a reader who turns up after the saved history is recognised as well. */
const FEW_SENDERS = 20;
/** Everything that the exposure map of this holder can depend on, but for the delegations: positions in `x.logs`, in chain order. */
export function holderRows(x: HistoryIndex, holderInput: string): number[] {
  const holder = low(holderInput);
  const { s, contracts } = x;
  const mine = s.transfers.get(holder) ?? [];
  // Every handle the holder can read, plus the amounts of its transfers that it cannot read: those are counted.
  const handles = new Set<Hex>([...(s.handlesOf.get(holder) ?? []), ...mine.map((t) => t.amount)]);
  // Both sides of its transfers: their operators and observers explain why an account got access.
  const sides = new Set<Addr>([holder, ...mine.flatMap((t) => [t.from, t.to])]);
  const at = new Set<number>();
  const take = (is: number[] = []) => is.forEach((i) => at.add(i));
  for (const h of handles) take(x.byHandle.get(h));
  for (const a of sides) take(x.permissions.get(a));
  take(x.transfers.get(holder));
  // Contracts that paid the holder, per token: whoever sent the token there first is probably the payer. Only an account
  // that can read a value of the holder is ever asked about, so a busy contract gives those senders and not thousands.
  const paidBy = new Set<string>();
  const readers = new Set<Addr>();
  for (const [h, o] of ownValues(s, holder, contracts).own) {
    for (const a of s.grants.get(h)?.keys() ?? []) readers.add(a);
    for (const t of o.transfers ?? []) if (t.to === holder && contracts.has(t.from)) paidBy.add(`${t.token}|${t.from}`);
  }
  for (const key of paidBy) {
    const first = x.firstSent.get(key);
    if (!first) continue;
    if (first.size <= FEW_SENDERS) take([...first.values()]);
    else for (const a of readers) if (first.has(a)) at.add(first.get(a)!);
  }
  return [...at].sort((a, b) => a - b);
}

export function holderFile(x: HistoryIndex, holderInput: string, asOf: Basis, labels: Labels): HolderFile {
  const holder = low(holderInput);
  const logs = holderRows(x, holder).map((i) => x.logs[i]!);
  const named = addressesNamed([...logs, ...delegationsOf(x)]);
  return {
    format: 2,
    holder,
    asOf,
    meta: { contracts: x.meta.contracts.filter((a) => named.has(a)), tokens: Object.fromEntries(Object.entries(x.meta.tokens).filter(([a]) => named.has(a as Addr))) },
    labels: Object.fromEntries(Object.entries(labels).filter(([a]) => a === holder || named.has(a as Addr))),
    logs,
  };
}

/** Every address that has something to show: a value, a payment, or a permission it gave. */
export function holdersIn(x: HistoryIndex): Addr[] {
  const out = new Set<Addr>([...x.s.handlesOf.keys(), ...x.s.transfers.keys(), ...x.permissions.keys(), ...[...x.s.delegations.values()].map((d) => d.delegator)]);
  out.delete(`0x${"0".repeat(40)}`);
  return [...out].sort();
}

/** Two lists in chain order into one. An event that is in both is kept once. */
export function mergeLogs(a: SlimLog[], b: SlimLog[]): SlimLog[] {
  const all = [...a, ...b].sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
  return all.filter((l, i) => !i || l[0] !== all[i - 1]![0] || l[2] !== all[i - 1]![2]);
}
