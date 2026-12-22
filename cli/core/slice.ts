import { low, type Addr, type Ev, type Pos } from "./events.js";
import type { Basis } from "./report.js";
import { contractsChosen, firstReader, giversOf, ownValues, tokensNamed } from "./exposure.js";
import { givenBy, type Grant, type State } from "./reducer.js";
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
  /** `token|account|who`: the first event that made `who` the operator, or the observer, of the account */
  chosen: Map<string, number[]>;
  /** the contracts that each account named when it let somebody move or read */
  named: Map<Addr, Set<Addr>>;
  /** the first event of each token that cannot be read, and the first in the second layout */
  special: Map<string, number>;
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
  const x: HistoryIndex = { s, logs, meta, contracts: new Set(meta.contracts), byHandle: new Map(), transfers: new Map(), permissions: new Map(), chosen: new Map(), named: contractsChosen(s), special: new Map(), firstSent: new Map(), delegations: [] };
  let i = -1;
  const choose = (key: string, at: number) => void (x.chosen.has(key) || x.chosen.set(key, [at]));
  const special = (key: string, at: number) => void (x.special.has(key) || x.special.set(key, at));
  for (const e of events) {
    i++;
    if ((e.kind === "transfer" || e.kind === "operator") && e.layout === 2) special(`layout|${e.token}`, i);
    if (e.kind === "allow") push(x.byHandle, e.handle, i);
    else if (e.kind === "public") for (const h of e.handles) push(x.byHandle, h, i);
    else if (e.kind === "delegate" || e.kind === "revoke") x.delegations.push(i);
    else if (e.kind === "malformed") special(`malformed|${e.token}`, i);
    else if (e.kind === "operator") {
      push(x.permissions, e.holder, i);
      if (e.until) choose(`operator|${e.token}|${e.holder}|${e.operator}`, i);
    } else if (e.kind === "observer") {
      push(x.permissions, e.account, i);
      choose(`observer|${e.token}|${e.account}|${e.current}`, i);
    }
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

/** Up to this many senders, or permissions of another account, are kept whole, so that a reader who turns up after the saved history is recognised as well. */
const FEW = 20;
/** Up to this many readers of a value that is not known to be the holder's are kept. On this chain no value has more than 22. */
const READERS = 30;
const NONE: Addr = `0x${"0".repeat(40)}`;
/** The place of an event in the whole list, from its place in the chain. */
function rowOf(logs: SlimLog[], p: Pos): number {
  let [lo, hi] = [0, logs.length - 1];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const l = logs[mid]!;
    if (l[0] < p.block || (l[0] === p.block && (l[1] < p.tx || (l[1] === p.tx && l[2] < p.log)))) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/**
 * Everything that the exposure map of this holder can depend on, but for the delegations: positions in `x.logs`, in chain
 * order. Anybody can write events that name the holder, or somebody the holder dealt with, so what others did is taken
 * only as far as a sentence in the report needs it (P6-C2).
 */
export function holderRows(x: HistoryIndex, holderInput: string): number[] {
  const holder = low(holderInput);
  const { s, contracts, logs } = x;
  const at = new Set<number>();
  const take = (is: number[] = []) => is.forEach((i) => at.add(i));
  const grant = (g: Grant | undefined) => {
    if (g) for (const c of giversOf(g)) at.add(rowOf(logs, givenBy(g, c)!));
  };
  const { own } = ownValues(s, holder, contracts);
  const amounts = new Set((s.transfers.get(holder) ?? []).map((t) => t.amount));
  for (const h of new Set<Hex>([...(s.handlesOf.get(holder) ?? []), ...amounts])) {
    const grants = s.grants.get(h);
    const mine = grants?.get(holder);
    // The holder's own values, and payments that it can read: everyone who can read them.
    if (own.has(h) || (mine && amounts.has(h)) || (x.byHandle.get(h)?.length ?? 0) <= READERS) {
      take(x.byHandle.get(h));
      continue;
    }
    // Any other value is only counted. A value that thousands can read would otherwise be thousands of rows in thousands of files.
    if (!grants) continue;
    if (!mine) grant(grants.values().next().value);
    else {
      grant(mine);
      for (const c of giversOf(mine)) for (const strict of [false, true]) grant(grants.get(firstReader(grants, c, holder, contracts, strict) ?? holder));
    }
  }
  take(x.permissions.get(holder));
  for (const t of tokensNamed(s, holder, own, x.named))
    for (const kind of ["malformed", "layout"]) {
      const i = x.special.get(`${kind}|${t}`);
      if (i !== undefined) at.add(i);
    }
  take(x.transfers.get(holder));
  // Contracts that paid the holder, per token: whoever sent the token there first is probably the payer. Only an account
  // that can read a value of the holder is ever asked about, so a busy contract gives those senders and not thousands.
  const paidBy = new Set<string>();
  const readers = new Set<Addr>();
  const sides = new Set<Addr>();
  for (const [h, o] of own) {
    const known = [...(s.grants.get(h)?.keys() ?? [])];
    for (const a of known) readers.add(a);
    for (const t of o.transfers ?? []) if (t.to === holder && contracts.has(t.from)) paidBy.add(`${t.token}|${t.from}`);
    // The operators and observers of the other side explain why an account got access.
    for (const side of o.parties) {
      if (side === holder || side === NONE || o.limit) continue;
      sides.add(side);
      for (const a of known) for (const kind of ["operator", "observer"]) take(x.chosen.get(`${kind}|${o.token}|${side}|${a}`));
    }
  }
  for (const side of sides) {
    const all = x.permissions.get(side);
    if (all && all.length <= FEW) take(all);
  }
  for (const key of paidBy) {
    const first = x.firstSent.get(key);
    if (!first) continue;
    if (first.size <= FEW) take([...first.values()]);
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
