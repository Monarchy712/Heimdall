import { keccak256, stringToBytes } from "viem";
import { WILDCARD } from "../lib/chains.js";
import { pool } from "../lib/pool.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";
import { describe, low, toEvent, type Addr, type Ev } from "./events.js";
import { giversOf, ownValues, tokensOfValue } from "./exposure.js";
import { reduce, type State } from "./reducer.js";
import type { Meta } from "./tape.js";

export interface DelegationKey {
  delegator: Addr;
  delegate: Addr;
  contract: Addr;
}
export interface HandleQuestion extends DelegationKey {
  handle: Hex;
}
export interface OperatorQuestion {
  token: Addr;
  holder: Addr;
  operator: Addr;
  layout: 1 | 2;
}
/** The chain's own answers at a block. `verify` compares them with the rebuilt state. */
export interface ChainView {
  header(block: number): Promise<{ hash: Hex; timestamp: number }>;
  /** `open[i]` for each handle, `allowed[i * accounts.length + j]` for each pair */
  matrix(block: number, handles: Hex[], accounts: Addr[]): Promise<{ open: Uint8Array; allowed: Uint8Array }>;
  delegationExpiry(block: number, q: DelegationKey[]): Promise<bigint[]>;
  handleDelegated(block: number, q: HandleQuestion[]): Promise<boolean[]>;
  denied(block: number, accounts: Addr[]): Promise<boolean[]>;
  /** null where the contract does not answer: any contract can emit a token's events without being one */
  operator(block: number, q: OperatorQuestion[]): Promise<({ active: boolean; limit: Hex | null } | null)[]>;
  /** null: the token does not answer */
  balance(block: number, q: { token: Addr; holder: Addr }[]): Promise<(Hex | null)[]>;
  observer(block: number, q: { token: Addr; account: Addr }[]): Promise<(Addr | null)[]>;
  isContract(block: number, accounts: Addr[]): Promise<boolean[]>;
}

/** A provider that can answer for the chain's state. Sources are tried in order; independent ones come first. */
export interface StateSource {
  name: string;
  /** true if this provider had no part in building the event list */
  independent: boolean;
  /** oldest block it keeps state for, if it does not keep everything */
  since?: number;
  view: ChainView;
}

export interface Mismatch {
  check: "access" | "public" | "delegation" | "delegated-handle" | "denied" | "operator" | "balance" | "observer" | "contract" | "event list" | "history";
  block: number;
  subject: string;
  rebuilt: string;
  chain: string;
  /** the event behind the difference, when it can be named */
  event: string | null;
  /** enough to look the event up on chain when the rebuilt state has none */
  find?: { handle: Hex; account: Addr } | { delegation: DelegationKey } | { operator: OperatorQuestion };
}
export interface Checkpoint {
  block: number;
  timestamp: number;
  /** answered by a provider that did not build the event list */
  independent: boolean;
  handles: number;
  accounts: number;
  /** (handle, account) pairs compared at this block, and how many of them were never granted at any time */
  pairs: number;
  neverGranted: number;
  delegations: number;
  operators: number;
  balances: number;
  other: number;
  mismatches: number;
}

const NONE: Addr = `0x${"0".repeat(40)}`;
const ZERO: Hex = `0x${"0".repeat(64)}`;
const ANY = low(WILDCARD);
/** Accounts that nobody has ever used, from a fixed seed, so a report can be reproduced. */
export const strangers = (n: number): Addr[] => Array.from({ length: n }, (_, i) => `0x${keccak256(stringToBytes(`heimdall never granted ${i}`)).slice(26)}` as Addr);
/** A fixed, spread-out sample: the first `n` by hash. */
const sample = <T extends string>(xs: Iterable<T>, n: number): T[] => [...xs].map((x) => [keccak256(stringToBytes(x)), x] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, n).map((x) => x[1]);

/**
 * The tokens `verify` asks about: those the holder has, and those it never had but gave someone a permission on. `scan`
 * shows both kinds (P5-A1).
 */
export function tokensOf(s: State, holder: Addr, contracts: ReadonlySet<Addr>): { held: Addr[]; early: Addr[] } {
  const held = heldIn(s, holder, contracts);
  const early = new Set<Addr>([...s.operators.values()].filter((o) => o.holder === holder).map((o) => o.token));
  for (const t of s.observers.get(holder)?.keys() ?? []) early.add(t);
  return { held: [...held].sort(), early: [...early].filter((t) => !held.has(t)).sort() };
}
const heldIn = (s: State, holder: Addr, contracts: ReadonlySet<Addr>) => new Set([...ownValues(s, holder, contracts).own.values()].filter((v) => v.type !== "appValues").flatMap(tokensOfValue));

/** What a PASS stands for, in plain words. Nothing Heimdall prints may promise more than this (ADR-012). */
export const COVERS = {
  yes: [
    "Every value this address can read, and every account that ever got access to one of them, compared with the chain at each checkpoint.",
    "Every delegation of those accounts, and the operators and observers of this address on every token that has at least one event of this address in the history.",
    "The complete list of access events, and all events of those tokens, compared with a provider that did not build the history.",
  ],
  no: [
    "A permission on a token that has no other event of this address: if the history had lost that one event, this check would not notice.",
    "What anybody did with an amount after reading it, and other addresses that the same person may have.",
    "A copy of an amount: a contract that may use it for one transaction can compute a new value from it and open that one to others. Nothing then appears on the amount itself.",
    "Rights that a token gives in its own code, for example agents who can move or freeze the tokens of every holder.",
  ],
};

/** Everything `verify` asks about: all values the holder can read, and everyone who ever got access to any of them. */
export function scope(final: State, holder: Addr) {
  const handles = final.handlesOf.get(holder) ?? [];
  const accounts = new Set<Addr>([holder]);
  const blocks = new Set<number>();
  for (const h of handles)
    for (const [a, g] of final.grants.get(h)!) {
      accounts.add(a);
      for (const c of giversOf(g)) accounts.add(c);
      blocks.add(g.pos.block);
    }
  for (const o of final.operators.values()) if (o.holder === holder) blocks.add(o.pos.block);
  for (const d of final.delegations.values()) if (accounts.has(d.delegator)) blocks.add(d.pos.block);
  return { handles, accounts: [...accounts], blocks: [...blocks].sort((a, b) => a - b) };
}

/**
 * Checkpoints: the block before the holder's first event, then blocks spread over the holder's own events, then the
 * pinned block. A holder with few events gets evenly spaced blocks as well, so there are always `n`.
 */
export function pickCheckpoints(blocks: number[], first: number, pinned: number, n: number): number[] {
  const out = new Set<number>([pinned]);
  if (blocks.length) out.add(blocks[0]! - 1);
  const want = Math.max(1, n - out.size);
  for (let i = 0; i < want && blocks.length; i++) out.add(blocks[Math.floor((i * (blocks.length - 1)) / Math.max(1, want - 1))]!);
  const from = blocks[0] ?? first;
  for (let i = 1; out.size < n && i < 4 * n; i++) out.add(from + Math.floor(((pinned - from) * i) / (4 * n)));
  return [...out].filter((b) => b >= first - 1).sort((a, b) => a - b);
}

export interface StateOptions {
  checkpoints?: number;
  /** compare every value of the holder with every account the ACL has ever named, at the last checkpoint */
  everyAccount?: boolean;
  /** the block at which `meta` was read, if that is not the last one */
  metaBlock?: number;
  /** the contracts as the tape recorded them at `metaBlock`. The list given to `verifyStates` may be newer */
  metaThen?: Addr[];
}
/** Each pair counts once in `distinct`, however many blocks it was compared at. */
export interface Pairs {
  distinct: number;
  granted: number;
  neverGranted: number;
  /** the same pairs compared again at other blocks */
  repeats: number;
}

/** The first source that answers. A source that fails is skipped, and the next one is asked. */
export async function firstAnswer<T>(sources: StateSource[], block: number, f: (s: StateSource) => Promise<T>): Promise<T> {
  let failed: unknown = new Error(`no provider keeps state for block ${block}`);
  for (const s of sources) {
    if (s.since !== undefined && block < s.since) continue;
    try {
      return await f(s);
    } catch (e) {
      failed = e;
    }
  }
  throw failed;
}

/** Rebuild the state at each checkpoint and compare it with the chain's view functions. No tolerances. */
export async function verifyStates(events: Ev[], holderInput: string, meta: Meta, first: number, pinned: number, sources: StateSource[], o: StateOptions = {}) {
  const holder = low(holderInput);
  const final = reduce(events, pinned);
  const sc = scope(final, holder);
  const contracts = new Set(meta.contracts);
  const mismatches: Mismatch[] = [];
  const checkpoints: Checkpoint[] = [];
  const never = strangers(10);
  const known = new Set(sc.accounts);
  const nearby = [...known, ...sample([...final.accounts].filter((a) => !known.has(a)), 40), ...never];
  const everyone = [...new Set([...known, ...final.accounts, ...never])];

  // One delegation question per triple that ever existed around these accounts, plus triples that never existed.
  const triples = new Map<string, DelegationKey>();
  const ask = (delegator: Addr, delegate: Addr, contract: Addr) => triples.set(`${delegator}|${delegate}|${contract}`, { delegator, delegate, contract });
  for (const d of final.delegations.values()) if (known.has(d.delegator) || d.delegate === holder) ask(d.delegator, d.delegate, d.contract);
  const { held: tokens, early } = tokensOf(final, holder, contracts);
  const guesses = [...sample(final.accounts, 8), ...never.slice(0, 2)];
  for (const g of guesses) {
    ask(holder, g, ANY);
    for (const t of tokens) {
      ask(holder, g, t);
      ask(t, g, ANY);
    }
  }
  const ops = new Map<string, OperatorQuestion>();
  const layoutOf = new Map<Addr, 1 | 2>();
  for (const l of [final.transfers.get(holder) ?? []].flat()) layoutOf.set(l.token, l.layout);
  for (const op of final.operators.values()) if (op.holder === holder && op.operator !== holder) ops.set(`${op.token}|${op.operator}`, { token: op.token, holder, operator: op.operator, layout: op.layout });
  for (const t of tokens) for (const g of guesses) if (g !== holder && !ops.has(`${t}|${g}`)) ops.set(`${t}|${g}`, { token: t, holder, operator: g, layout: layoutOf.get(t) ?? 1 });
  const observed = [...new Set(events.filter((e) => e.kind === "observer").map((e) => e.token))].filter((t) => tokens.includes(t) || early.includes(t));
  const noAnswer = new Map<Addr, boolean>();

  const metaBlock = o.metaBlock ?? pinned;
  const then = new Set(o.metaThen ?? meta.contracts);
  const metaAccounts = metaBlock === pinned ? final.accounts : reduce(events, metaBlock).accounts;
  // The tape's own range gets the usual checkpoints, and a block after it gets one more.
  const blocks = [...new Set([...pickCheckpoints(sc.blocks.filter((b) => b <= metaBlock), first, metaBlock, o.checkpoints ?? 12), pinned])].sort((a, b) => a - b);
  const answeredBy = new Map<number, string>();
  const check = async (block: number, { view, independent, name }: StateSource) => {
    const s = block === pinned ? final : reduce(events, block);
    const last = block === pinned;
    const accounts = last && o.everyAccount ? everyone : nearby;
    const found: Mismatch[] = [];
    const { timestamp } = await view.header(block);

    const m = await view.matrix(block, sc.handles, accounts);
    let neverGranted = 0;
    sc.handles.forEach((h, i) => {
      const now = s.grants.get(h);
      const ever = final.grants.get(h);
      const open = s.public.has(h);
      if (open !== (m.open[i] === 1))
        found.push({ check: "public", block, subject: `handle ${h}`, rebuilt: open ? "public" : "not public", chain: open ? "not public" : "public", event: open ? describe({ ...s.public.get(h)!.pos, kind: "public", caller: s.public.get(h)!.caller, handles: [h] }) : null });
      accounts.forEach((a, j) => {
        const g = now?.get(a);
        if (!ever?.has(a)) neverGranted++;
        if ((g !== undefined) === (m.allowed[i * accounts.length + j] === 1)) return;
        found.push({ check: "access", block, subject: `account ${a} on handle ${h}`, rebuilt: g ? "allowed" : "not allowed", chain: g ? "not allowed" : "allowed", event: g ? describe({ ...g.pos, kind: "allow", caller: g.caller, account: a, handle: h }) : null, ...(g ? {} : { find: { handle: h, account: a } }) });
      });
    });

    const keys = [...triples.values()];
    const expiries = await view.delegationExpiry(block, keys);
    keys.forEach((k, i) => {
      const d = s.delegations.get(`${k.delegator}|${k.delegate}|${k.contract}`);
      const mine = d?.expiry ?? 0n;
      if (mine !== expiries[i])
        found.push({ check: "delegation", block, subject: `${k.delegator} to ${k.delegate} for ${k.contract}`, rebuilt: `expiry ${mine}`, chain: `expiry ${expiries[i]}`, event: d ? `last known change: block ${d.pos.block}, log ${d.pos.log}, tx ${d.pos.hash}` : null, find: { delegation: k } });
    });

    const now = ownValues(s, holder, contracts);
    const heldNow = heldIn(s, holder, contracts);
    const qs = [...ops.values()].filter((q) => s.operators.has(`${q.token}|${q.holder}|${q.operator}`) || heldNow.has(q.token));
    const answers = await view.operator(block, qs);
    qs.forEach((q, i) => {
      const op = s.operators.get(`${q.token}|${q.holder}|${q.operator}`);
      const active = op !== undefined && op.until >= timestamp;
      const limit = active ? op.limit : null;
      const c = answers[i];
      if (!c) noAnswer.set(q.token, heldNow.has(q.token) || !!noAnswer.get(q.token));
      else if (active !== c.active || limit !== c.limit)
        found.push({ check: "operator", block, subject: `${q.operator} for ${holder} on ${q.token}`, rebuilt: `${active ? "active" : "not active"}${limit ? `, limit ${limit}` : ""}`, chain: `${c.active ? "active" : "not active"}${c.limit ? `, limit ${c.limit}` : ""}`, event: op ? describe({ ...op.pos, kind: "operator", ...op }) : null, find: { operator: q } });
    });

    // The current balance handle must be the last one the events gave the holder: this catches a missing transfer.
    const held = tokens.filter((t) => heldNow.has(t));
    const bal = await view.balance(block, held.map((token) => ({ token, holder })));
    held.forEach((t, i) => {
      const mine = now.latestBalance.get(t) ?? ZERO;
      if (!bal[i]) noAnswer.set(t, true);
      else if (mine !== bal[i]) found.push({ check: "balance", block, subject: `current balance handle of ${holder} on ${t}`, rebuilt: mine, chain: bal[i]!, event: null });
    });

    const watch = observed.filter((t) => heldNow.has(t) || s.observers.get(holder)?.has(t));
    const obs = await view.observer(block, watch.map((token) => ({ token, account: holder })));
    watch.forEach((t, i) => {
      const last = s.observers.get(holder)?.get(t)?.at(-1);
      const mine = last && !last.to ? last.observer : NONE;
      if (!obs[i]) noAnswer.set(t, heldNow.has(t) || !!noAnswer.get(t));
      else if (mine !== obs[i]) found.push({ check: "observer", block, subject: `observer of ${holder} on ${t}`, rebuilt: mine, chain: obs[i]!, event: null });
    });

    let other = watch.length;
    if (last) {
      // How the ACL combines grants and delegations, wildcard and expiry included.
      const hs = sample(sc.handles, 6);
      const hq = keys.flatMap((k) => (tokens.length ? tokens.slice(0, 3) : [ANY]).flatMap((c) => hs.map((handle) => ({ delegator: k.delegator, delegate: k.delegate, contract: k.contract === ANY ? c : k.contract, handle }))));
      const unique = [...new Map(hq.map((q) => [`${q.delegator}|${q.delegate}|${q.contract}|${q.handle}`, q])).values()].filter((q) => q.contract !== ANY);
      const got = await view.handleDelegated(block, unique);
      unique.forEach((q, i) => {
        const live = (c: Addr) => (s.delegations.get(`${q.delegator}|${q.delegate}|${c}`)?.expiry ?? 0n) > BigInt(timestamp);
        const g = s.grants.get(q.handle);
        const mine = (live(q.contract) || live(ANY)) && !!g?.has(q.delegator) && !!g.has(q.contract);
        if (mine !== got[i]) found.push({ check: "delegated-handle", block, subject: `${q.delegate} for ${q.delegator} on ${q.contract}, handle ${q.handle}`, rebuilt: String(mine), chain: String(got[i]), event: null });
      });
      const den = await view.denied(block, sc.accounts);
      sc.accounts.forEach((a, i) => {
        if (s.denied.has(a) !== den[i]) found.push({ check: "denied", block, subject: `account ${a}`, rebuilt: String(s.denied.has(a)), chain: String(den[i]), event: null });
      });
      other += unique.length + sc.accounts.length;
    }
    // Whether an address is a contract can change later: a smart wallet can be paid before it is deployed. So the tape's
    // own list is checked at its last block, and what is new or different since then at the recent block (P7-F).
    const kinds = block === metaBlock ? then : contracts;
    const typed = sc.accounts.filter((a) => (block === metaBlock && metaAccounts.has(a)) || (last && (!metaAccounts.has(a) || then.has(a) !== contracts.has(a))));
    const code = await view.isContract(block, typed);
    typed.forEach((a, i) => {
      if (kinds.has(a) !== code[i]) found.push({ check: "contract", block, subject: `account ${a}`, rebuilt: kinds.has(a) ? "contract" : "wallet", chain: code[i] ? "contract" : "wallet", event: null });
    });
    other += typed.length;
    answeredBy.set(block, name);
    const checkpoint: Checkpoint = { block, timestamp, independent, handles: sc.handles.length, accounts: accounts.length, pairs: sc.handles.length * accounts.length, neverGranted, delegations: keys.length, operators: qs.length, balances: held.length, other, mismatches: found.length };
    return { checkpoint, found };
  };
  // A block that no provider answers for is named. It must not hide what the others found (P7-F).
  const unanswered: { block: number; error: unknown }[] = [];
  for (const r of await pool(blocks, 4, (block) => firstAnswer(sources, block, (src) => check(block, src)).catch((error: unknown) => void unanswered.push({ block, error })))) {
    if (!r) continue;
    checkpoints.push(r.checkpoint);
    mismatches.push(...r.found);
  }
  const distinct = sc.handles.length * (o.everyAccount ? everyone : nearby).length;
  const granted = sc.handles.reduce((n, h) => n + final.grants.get(h)!.size, 0);
  const pairs: Pairs = { distinct, granted, neverGranted: distinct - granted, repeats: checkpoints.reduce((n, c) => n + c.pairs, 0) - distinct };
  return { checkpoints, mismatches, unanswered, pairs, answeredBy, noAnswer: [...noAnswer].map(([token, held]) => ({ token, held })).sort((a, b) => (a.token < b.token ? -1 : 1)), handles: sc.handles.length, accountsEver: final.accounts.size, problems: final.problems };
}

/** Compare two event lists for the same blocks, position by position. Every difference is named. */
export function compareLists(tape: SlimLog[], other: SlimLog[], source: string): Mismatch[] {
  const key = (l: SlimLog) => `${l[0]}:${l[2]}`;
  const body = (l: SlimLog) => JSON.stringify(l).toLowerCase();
  const theirs = new Map(other.map((l) => [key(l), l]));
  const mine = new Map<string, SlimLog>();
  const out: Mismatch[] = [];
  const add = (l: SlimLog, rebuilt: string, chain: string) => out.push({ check: "event list", block: l[0], subject: `log ${l[2]} of block ${l[0]}`, rebuilt, chain, event: name(l) });
  for (const l of tape) {
    if (mine.has(key(l))) {
      add(l, "listed twice", "once");
      continue;
    }
    mine.set(key(l), l);
    const t = theirs.get(key(l));
    if (!t) add(l, "listed", `not returned by ${source}`);
    else if (body(t) !== body(l)) add(l, "altered", `${source} has ${name(t)}`);
  }
  for (const l of other) if (!mine.has(key(l))) add(l, "missing", `returned by ${source}`);
  return out;
}
const name = (l: SlimLog) => {
  try {
    return describe(toEvent(l));
  } catch {
    return `an event that does not decode, block ${l[0]}, log ${l[2]}, tx ${l[3]}`;
  }
};
