import { getAddress } from "viem";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import { before, low, type Addr, type Pos } from "./events.js";
import { givenBy, type Delegation, type Grant, type State, type Transfer } from "./reducer.js";
import type { Meta } from "./tape.js";

/**
 * The exposure map of one holder: who can move the tokens, and who can read the encrypted amounts. Pure: it depends only
 * on the state, the block's timestamp and the address facts saved with the tape.
 */
export type Level = "EXPECTED" | "REVIEW";
export type Kind = "contract" | "wallet";
type Why = "operator" | "other-side-operator" | "observer" | "past-observer" | "other-side-observer" | "you-allowed" | "self-grant" | "token-allowed" | "app-allowed" | "re-share" | "probable-payer";
/**
 * amounts: transfers. balances: token balances. appValues: values another contract made and gave the holder first; the
 * encrypted limit of an operator counts as one.
 */
export interface Count {
  amounts: number;
  balances: number;
  appValues: number;
}

export interface Example {
  handle: Hex;
  block: number;
  tx: Hex;
}
export interface Reason {
  code: Why;
  text: string;
  count: Count;
  /** who gave the access, when that is neither the holder, the token nor the account itself */
  via: Addr[];
  example: Example;
}
export interface Reader {
  account: Addr;
  kind: Kind;
  level: Level;
  /** why some or all of its access is expected */
  roles: ("token" | "other side of a transfer" | "the app itself" | "an operator, for its own limit" | "Heimdall's disclosure contract" | "the auditor of a total you disclosed")[];
  expected: Count;
  review: Count;
  /** tokens whose current balance this account can read, beyond what is expected */
  currentBalanceOf: string[];
  reasons: Reason[];
}
export interface Mover {
  account: Addr;
  kind: Kind;
  /** the symbol, which any contract can copy; `tokenAddress` cannot be copied */
  token: string;
  tokenAddress: Addr;
  layout: 1 | 2;
  level: "REVIEW";
  until: string;
  /** null: no limit. Otherwise the encrypted limit, which the holder can decrypt */
  limit: Hex | null;
  reason: string;
  set: { block: number; tx: Hex };
}
/** Someone the holder let watch one token (OpenZeppelin's ERC7984ObserverAccess). */
export interface Observer {
  account: Addr;
  kind: Kind;
  token: string;
  tokenAddress: Addr;
  /** true if the token has never reached the holder */
  later: boolean;
  reason: string;
  set: { block: number; tx: Hex };
}
export interface Delegate {
  delegator: Addr;
  account: Addr;
  kind: Kind;
  level: "REVIEW";
  scope: "every contract" | string;
  /** the contract the delegation names, or the ACL's address for "every contract" */
  contract: Addr;
  until: string;
  count: Count;
  /** tokens whose current balance it can read */
  currentBalanceOf: string[];
  reason: string;
  set: { block: number; tx: Hex };
}
export interface Exposure {
  holder: Addr;
  tokens: { token: Addr; symbol: string; amounts: number; balances: number; observer: Addr | null }[];
  canMove: Mover[];
  /** active operators on tokens that have never reached the holder: nothing to move yet, everything as soon as there is */
  canMoveLater: Mover[];
  observers: Observer[];
  delegates: Delegate[];
  /** ADR-006: always one entry per token, with an empty list when the token has set no reader */
  tokenLevelReaders: { token: Addr; symbol: string; readers: Delegate[] }[];
  delegatesOfOthers: Delegate[];
  permanentAccess: Reader[];
  /** contracts, other than the holder's tokens, that gave it encrypted values */
  apps: { app: Addr; kind: Kind; yours: number; shared: number }[];
  public: { count: Count; reasons: { text: string; count: number; example: Example }[] };
  notCounted: {
    expiredOperators: number;
    endedDelegations: number;
    transfersWithAmountsUnknownToTheAcl: number;
    transfersTheHolderCannotRead: number;
  };
  summary: Summary & { conclusion: string };
}
/** Accounts to review, by what they can do. One account can be in more than one of the first three. */
export interface Summary {
  needReview: number;
  canMove: number;
  /** can move only tokens that never reached the holder so far. An account can be in both */
  canMoveLater: number;
  /** can read at least one transfer amount or balance, old or current */
  canReadPayments: number;
  /** of those, how many can read a balance that is still current */
  canReadCurrentBalance: number;
  /** can read values that apps made for the holder, and no transfer or balance */
  canReadOnlyAppValues: number;
  /** a delegate with nothing to read so far */
  canReadNothingYet: number;
  /** the holder's observers that have read nothing yet: they get every new payment */
  willRead: number;
  expectedAccounts: number;
  publicValues: Count;
  /**
   * Values this address can read that are not known to be its own: another account got access first, or it gave itself
   * the access. Not counted for review, and never left out of the text. `apps` made the first kind.
   */
  sharedValues: { values: number; apps: Addr[]; selfGranted: number };
  /** values that reached the holder after the saved history ends and may be older: their earlier readers are not known yet */
  mayBeOlder: number;
  /** totals that the holder gave to auditors with ScopedDisclosure: access it chose, so not for review, but always shown */
  totalsDisclosed: { totals: number; auditors: Addr[] };
  /** accounts that can move, per token: any contract can say that it is a known token and that everybody is an operator */
  movable: { token: string; accounts: number }[];
  /** tokens that also sent events of a known kind that cannot be read. A permission may be missing */
  unclear: string[];
}

export interface Own {
  /** the token, or for app values the app */
  token: Addr;
  type: keyof Count;
  /** other tokens that gave the holder this value and say that it was a transfer or balance of theirs */
  also?: Addr[];
  /** both sides of the transfer, or the operator whose limit this is. If several tokens claim the value: those that all of them name */
  parties: Set<Addr>;
  /** the holder's transfers with this amount */
  transfers?: Transfer[];
  limit?: true;
}
const zero = (): Count => ({ amounts: 0, balances: 0, appValues: 0 });
const total = (c: Count) => c.amounts + c.balances + c.appValues;

const ANY = low(WILDCARD);
const NONE: Addr = `0x${"0".repeat(40)}`;
const DISCLOSURE = new Set<Addr>(CHAIN.disclosureContracts);
const FOREVER = 4_102_444_800; // 1 Jan 2100: anything later is shown as "no expiry"
export const show = (a: Addr) => getAddress(a);
export const until = (t: number | bigint) => (Number(t) >= FOREVER ? "no expiry" : new Date(Number(t) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC");
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const values = (c: Count) => {
  const parts = [c.amounts ? plural(c.amounts, "amount") : "", c.balances ? plural(c.balances, "balance") : "", c.appValues ? plural(c.appValues, "app value") : ""].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "nothing yet");
};

/**
 * The holder's own encrypted values.
 * - An amount is the holder's if it is in a transfer to or from the holder AND the contract that emitted the transfer is
 *   the one that gave the holder access. Without the second condition, a fake token could name someone else's handle in
 *   its event and make its author look like the other side of a real transfer.
 *   If several contracts meet it for one value, nobody can say which is the real token. Each one counts as a token of the
 *   holder, and an account is the other side only if all of them say so: a false claim can add to the report, but it
 *   never hides anything.
 * - Any other value is the holder's if the holder is the first wallet that got access to it. Contracts may come earlier:
 *   an app often lets a helper contract compute the value first. A holder that is itself a contract must be the first
 *   account after the one that gave the access. If someone else came first (an amount shared with an auditor, a pool
 *   total), the value is counted as shared, not as the holder's.
 * - Such a value is a balance if the token gave it in a transaction with one of the holder's transfers, otherwise it is
 *   an app value. For a balance, only the token's own grants say who came first: a payer's contract can make the same
 *   encrypted value a moment earlier and open it to anybody (P6-C2).
 * - The current balance is the last one that the token opened before its last transfer event of that transaction. Some
 *   tokens open one more value after the event, and anybody can make a freezable token do that. If nothing was opened
 *   before the event, it is the last one after it.
 */
export function ownValues(s: State, holder: Addr, contracts: ReadonlySet<Addr>) {
  const own = new Map<Hex, Own>();
  /** `token|transaction`: the last transfer event of the holder in it */
  const inTx = new Map<string, Pos>();
  const claims = new Map<Hex, Map<Addr, Transfer[]>>();
  const newest = new Map<Addr, { h: Hex; pos: Pos; early: boolean }>();
  const sent = new Map<Addr, Pos[]>();
  let unknown = 0;
  let unreadable = 0;
  for (const t of s.transfers.get(holder) ?? []) {
    // Some tokens open the new balance to the holder, but not the amount. Only the token's own values are looked up by
    // this key, so an event from any other contract changes nothing. Checked against 42 real balances (P5-A1).
    inTx.set(`${t.token}|${t.pos.hash}`, t.pos);
    const mine = s.grants.get(t.amount)?.get(holder);
    const given = givenBy(mine, t.token);
    if (!given) {
      if (s.grants.has(t.amount)) unreadable++;
      else unknown++;
      continue;
    }
    (sent.get(t.token) ?? sent.set(t.token, []).get(t.token)!).push(t.pos);
    // A value is new in the block in which the holder first got it. Whoever opens it to the holder again later cannot say
    // what it is: anybody with access can do that, and would make itself "the other side" of a payment. The same for an
    // event that names an older value.
    if (given.block !== mine!.pos.block || t.pos.block !== given.block) continue;
    const c = claims.get(t.amount) ?? new Map<Addr, Transfer[]>();
    claims.set(t.amount, c.set(t.token, [...(c.get(t.token) ?? []), t]));
  }
  /** Contracts that opened this value to the holder as one opens a balance. */
  const balanceOf = (h: Hex) => {
    const grants = s.grants.get(h)!;
    const mine = grants.get(holder)!;
    return giversOf(mine).filter((c) => c !== holder && givenBy(mine, c)!.block === mine.pos.block && inTx.has(`${c}|${givenBy(mine, c)!.hash}`) && firstReader(grants, c, holder, contracts, true) === holder);
  };
  for (const [h, c] of claims) {
    if (balanceOf(h).some((t) => !c.has(t))) continue; // one contract calls it a payment, another one a balance
    const first = s.grants.get(h)!.get(holder)!.caller;
    const token = c.has(first) ? first : [...c.keys()][0]!;
    const sides = [...c.values()].map((ts) => new Set(ts.flatMap((t) => [t.from, t.to])));
    const also = [...c.keys()].filter((t) => t !== token);
    // If a contract that has nothing to do with this payment opened the value first, it was that contract's value before
    // anybody called it a payment. Then nobody is excused (P7-F).
    const known = c.has(first) || sides.every((x) => x.has(first));
    own.set(h, { token, type: "amounts", parties: new Set(known ? [...sides[0]!].filter((a) => sides.every((x) => x.has(a))) : []), transfers: [...c.values()].flat(), ...(also.length ? { also } : {}) });
  }
  const shared = new Map<Addr, number>();
  for (const h of s.handlesOf.get(holder) ?? []) {
    if (own.has(h)) continue;
    const grants = s.grants.get(h)!;
    const mine = grants.get(holder)!;
    // The same rule as for amounts: only a contract that gave the holder this value can say that it is a limit.
    // A new limit is opened right before the event that names it. A holder can also name its own balance as a limit.
    const asLimit = (c: Addr) => [...(s.limits.get(`${h}|${c}|${holder}`) ?? [])].filter(([, p]) => {
      const g = givenBy(mine, c)!;
      return g.block === mine.pos.block && g.hash === p.hash && !(sent.get(c) ?? []).some((x) => before(g, x) < 0 && before(x, p) < 0);
    });
    const limiter = giversOf(mine).find((c) => asLimit(c).length);
    if (limiter && !balanceOf(h).some((t) => t !== limiter)) {
      own.set(h, { token: limiter, type: "appValues", parties: new Set(asLimit(limiter).map(([a]) => a)), limit: true });
      continue;
    }
    const [token, ...also] = balanceOf(h);
    if (!token) {
      const { caller } = mine;
      if (caller === holder || firstReader(grants, caller, holder, contracts, false) !== holder) shared.set(caller, (shared.get(caller) ?? 0) + 1);
      else own.set(h, { token: caller, type: "appValues", parties: new Set() });
      continue;
    }
    own.set(h, { token, type: "balances", parties: new Set(), ...(also.length ? { also } : {}) });
    for (const t of [token, ...also]) {
      const pos = givenBy(mine, t)!;
      const x = { h, pos, early: before(pos, inTx.get(`${t}|${pos.hash}`)!) < 0 };
      const y = newest.get(t);
      if (!y || (x.pos.block - y.pos.block || x.pos.tx - y.pos.tx || Number(x.early) - Number(y.early) || x.pos.log - y.pos.log) > 0) newest.set(t, x);
    }
  }
  return { own, shared, latestBalance: new Map([...newest].map(([t, x]) => [t, x.h])), unknown, unreadable };
}
/** The token of a value, or all of them if several claim it. */
export const tokensOfValue = (o: Own): Addr[] => (o.also ? [o.token, ...o.also] : [o.token]);
/** Everybody who gave this access. */
export const giversOf = (g: Grant): Addr[] => (g.also ? [g.caller, ...g.also.keys()] : [g.caller]);
/**
 * The account whose value this probably is: the first one that got it, not counting contracts. For a holder that is
 * itself a contract, contracts count too, and so they do for a total of our own disclosure contract: it opens the total
 * to the holder first, who may be a multisig, and then to the auditor. `strict`: only what `caller` itself gave counts.
 */
export function firstReader(grants: ReadonlyMap<Addr, Grant>, caller: Addr, holder: Addr, contracts: ReadonlySet<Addr>, strict: boolean): Addr | undefined {
  const every = contracts.has(holder) || DISCLOSURE.has(caller);
  let best: { a: Addr; pos: Pos } | undefined;
  for (const [a, g] of grants) {
    if (a === caller || (!every && contracts.has(a))) continue;
    if (!strict) return a; // they are in the order in which each account got its first access
    const pos = givenBy(g, caller);
    if (pos && (!best || before(pos, best.pos) < 0)) best = { a, pos };
  }
  return best?.a;
}

/** The contracts that each account named when it let somebody move or read. One pass for everybody: the site asks for each of 40,000 addresses. */
export function contractsChosen(s: State): Map<Addr, Set<Addr>> {
  const out = new Map<Addr, Set<Addr>>();
  const add = (a: Addr, c: Addr) => void (out.get(a)?.add(c) ?? out.set(a, new Set([c])));
  for (const o of s.operators.values()) add(o.holder, o.token);
  for (const d of s.delegations.values()) add(d.delegator, d.contract);
  return out;
}
/** Every token that the report says something about. */
export const tokensNamed = (s: State, holder: Addr, own: ReadonlyMap<Hex, Own>, chosen = contractsChosen(s)): Set<Addr> =>
  new Set([
    ...[...own.values()].filter((o) => o.type !== "appValues").flatMap(tokensOfValue),
    ...(chosen.get(holder) ?? []),
    ...(s.observers.get(holder)?.keys() ?? []),
  ]);

/**
 * `unsure`: values that may be older than the saved history (core/fresh.ts). Only the web page has any. They are counted
 * like all others, by what is known, and the summary says that earlier readers may be missing.
 */
export function exposure(s: State, holderInput: string, timestamp: number, meta: Meta, unsure: ReadonlySet<Hex> = new Set()): Exposure {
  const holder = low(holderInput);
  const contracts = new Set(meta.contracts);
  const { own, shared, latestBalance, unknown, unreadable } = ownValues(s, holder, contracts);
  const kind = (a: Addr): Kind => (contracts.has(a) ? "contract" : "wallet");
  const held = new Map<Addr, Count>();
  const apps = new Map<Addr, number>();
  for (const o of own.values()) {
    if (o.limit) continue;
    if (o.type === "appValues") {
      apps.set(o.token, (apps.get(o.token) ?? 0) + 1);
      continue;
    }
    for (const t of tokensOfValue(o)) {
      const c = held.get(t) ?? zero();
      c[o.type]++;
      held.set(t, c);
    }
  }
  const tokens = [...held.keys()].sort();
  const observerNow = (t: Addr) => {
    const o = s.observers.get(holder)?.get(t)?.at(-1);
    return o && !o.to ? o.observer : null;
  };
  // Any contract can use the name of a known token. If two tokens in this report share a name, each is shown with its
  // address, so that no sentence about one can be taken for the other (P6-C2).
  const named = tokensNamed(s, holder, own);
  const users = new Map<string, number>();
  for (const t of named) users.set(meta.tokens[t]?.symbol ?? "", (users.get(meta.tokens[t]?.symbol ?? "") ?? 0) + 1);
  const sym = (t: Addr) => {
    const name = meta.tokens[t]?.symbol;
    if (!name) return show(t);
    return (users.get(name) ?? 0) > (named.has(t) ? 1 : 0) ? `${name} at ${show(t)}` : name;
  };

  // Who can move the tokens
  // A token that gave the holder a value may hold tokens for it, also when it reports no payment.
  const gave = new Set([...(s.handlesOf.get(holder) ?? [])].filter((h) => !own.get(h)?.limit).flatMap((h) => giversOf(s.grants.get(h)!.get(holder)!)));
  const canMove: Mover[] = [];
  const canMoveLater: Mover[] = [];
  let expiredOperators = 0;
  for (const o of s.operators.values()) {
    if (o.holder !== holder || o.operator === holder) continue;
    if (o.until < timestamp) {
      expiredOperators++;
      continue;
    }
    const t = until(o.until);
    const when = t === "no expiry" ? ", with no expiry" : ` until ${t}`;
    const later = !held.has(o.token) && !gave.has(o.token);
    const reason = later
      ? `Can move ${o.limit ? "" : "any "}${sym(o.token)} you receive later${o.limit ? ", up to an encrypted limit" : ""}${o.limit && t !== "no expiry" ? "," : ""}${when}.`
      : `Can move ${o.limit ? "up to an encrypted limit" : "any amount"} of your ${sym(o.token)}${when}.${held.has(o.token) ? "" : " This token reports no payments to you, so we cannot tell whether you hold any now."}`;
    (later ? canMoveLater : canMove).push({ account: show(o.operator), kind: kind(o.operator), token: sym(o.token), tokenAddress: show(o.token), layout: s.layouts.get(o.token) ?? o.layout, level: "REVIEW", until: t, limit: o.limit, reason, set: at(o.pos) });
  }
  const observers: Observer[] = [];
  for (const list of s.observers.get(holder)?.values() ?? []) {
    const w = list.at(-1)!;
    if (w.to || w.observer === holder) continue;
    const later = !held.has(w.token);
    observers.push({ account: show(w.observer), kind: kind(w.observer), token: sym(w.token), tokenAddress: show(w.token), later, reason: later ? `Will read every ${sym(w.token)} payment and balance you receive later, as your observer.` : `Reads every new ${sym(w.token)} payment and balance of yours, as your observer.`, set: at(w.from) });
  }

  // Who can read through a delegation (ADR-004): of the holder, of the token contract, or of any other reader
  const delegates: Delegate[] = [];
  const byToken = new Map<Addr, Delegate[]>(tokens.map((t) => [t, []]));
  const viaOthers: Delegate[] = [];
  let endedDelegations = 0;
  const covered = (d: Delegation) => {
    const c = zero();
    const current = new Set<string>();
    for (const [h, o] of own) {
      const g = s.grants.get(h)!;
      if (!g.has(d.delegator) || (d.contract !== ANY && !g.has(d.contract))) continue;
      c[o.type]++;
      for (const t of tokensOfValue(o)) if (latestBalance.get(t) === h) current.add(sym(t));
    }
    return { c, current: [...current].sort() };
  };
  for (const d of s.delegations.values()) {
    const mine = d.delegator === holder;
    if (d.delegate === holder) continue;
    // Already over in the second it expires, unlike an operator (seen live, see the ledger).
    if (d.expiry <= BigInt(timestamp)) {
      if (mine) endedDelegations++;
      continue;
    }
    const { c, current } = covered(d);
    if (!mine && total(c) === 0) continue;
    const scope = d.contract === ANY ? "every contract" : sym(d.contract);
    const when = until(d.expiry) === "no expiry" ? "with no expiry" : `until ${until(d.expiry)}`;
    const what = values(c);
    const reason = mine
      ? `You let it decrypt everything you can read on ${scope}, ${when}: ${what} so far.`
      : held.has(d.delegator)
        ? `The token contract ${sym(d.delegator)} lets it read ${d.contract === ANY || d.contract === d.delegator ? "every holder's amounts" : `the amounts that ${scope} can read too`}, ${when}. Only the token's owner can end this.`
        : `Can read ${what} of yours ${when}, because ${show(d.delegator)} can and lets it.`;
    const entry: Delegate = { delegator: show(d.delegator), account: show(d.delegate), kind: kind(d.delegate), level: "REVIEW", scope, contract: show(d.contract), until: until(d.expiry), count: c, currentBalanceOf: current, reason, set: at(d.pos) };
    if (mine) delegates.push(entry);
    else if (held.has(d.delegator)) byToken.get(d.delegator)!.push(entry);
    else viaOthers.push(entry);
  }

  // Who had already sent a token to the contract that paid the holder. It is probably the payer, but no more than that:
  // anyone can send tokens to a contract, so this only explains the access and never makes it EXPECTED (P4-A1).
  const firstSent = new Map<Addr, Map<string, Pos>>();
  const fundedBefore = (token: Addr, sender: Addr, contract: Addr, payment: Pos) => {
    let m = firstSent.get(contract);
    if (!m) {
      firstSent.set(contract, (m = new Map()));
      for (const t of s.transfers.get(contract) ?? []) if (t.to === contract && !m.has(`${t.token}|${t.from}`)) m.set(`${t.token}|${t.from}`, t.pos);
    }
    const first = m.get(`${token}|${sender}`);
    return !!first && before(first, payment) < 0;
  };

  // Who has permanent access
  interface Group {
    code: Why;
    token: Addr;
    count: Count;
    via: Set<Addr>;
    example: Example;
    last: Pos | null;
  }
  const readers = new Map<Addr, { roles: Set<Reader["roles"][number]>; expected: Count; review: Count; current: Set<string>; reasons: Map<string, Group> }>();
  const totals = new Set<Hex>();
  for (const [h, o] of own) {
    for (const [a, g] of s.grants.get(h)!) {
      if (a === holder) continue;
      let r = readers.get(a);
      if (!r) readers.set(a, (r = { roles: new Set(), expected: zero(), review: zero(), current: new Set(), reasons: new Map() }));
      // A token is expected on its own values only. Any contract can send the holder a transfer, so having sent one
      // says nothing about the holder's other values (ADR-009).
      // Heimdall's own disclosure contracts are known by address. They have no owner and no upgrade, and give an auditor
      // the total only, on the holder's own order (ADR-014).
      const tokenGave = givenBy(g, o.token);
      const role = DISCLOSURE.has(a) && givenBy(g, holder) ? "Heimdall's disclosure contract" : DISCLOSURE.has(o.token) && tokenGave && a !== o.token ? "the auditor of a total you disclosed" : a === o.token ? (o.type === "appValues" && !o.limit ? "the app itself" : "token") : !o.parties.has(a) ? null : o.limit ? "an operator, for its own limit" : "other side of a transfer";
      if (role) {
        if (role === "the auditor of a total you disclosed") totals.add(h);
        r.roles.add(role);
        r.expected[o.type]++;
        continue;
      }
      r.review[o.type]++;
      for (const t of tokensOfValue(o)) if (latestBalance.get(t) === h) r.current.add(sym(t));
      // The zero address is the other side of a mint or a burn. It chooses nobody.
      const others = [...o.parties].filter((p) => p !== holder && p !== NONE);
      // A permission explains the access only if it was there first.
      const wasOperator = (x: Addr) => {
        const first = s.operators.get(`${o.token}|${x}|${a}`)?.first;
        return !!first && !!tokenGave && before(first, tokenGave) < 0;
      };
      const watched = (x: Addr) => (s.observers.get(x)?.get(o.token) ?? []).filter((w) => w.observer === a && !!tokenGave && w.from.block <= tokenGave.block);
      const mine = watched(holder);
      let code: Why;
      let last: Pos | null = null;
      // Whoever gave it first counts, but nobody can hide what the holder or the token gave by giving it a moment before.
      const from = g.caller === holder || g.caller === o.token ? g.caller : givenBy(g, holder) ? holder : tokenGave ? o.token : g.caller;
      if (from === holder) code = "you-allowed";
      else if (from === a) code = "self-grant";
      else if (from !== o.token) code = o.transfers?.some((t) => t.to === holder && t.from === from && contracts.has(t.from) && fundedBefore(o.token, a, t.from, t.pos)) ? "probable-payer" : "re-share";
      else if (o.type === "appValues") code = "app-allowed";
      else if (mine.length) {
        last = mine.at(-1)!.to;
        code = last ? "past-observer" : "observer";
      } else if (wasOperator(holder)) code = "operator";
      else if (others.some((x) => wasOperator(x))) code = "other-side-operator";
      else if (others.some((x) => watched(x).length)) code = "other-side-observer";
      else code = "token-allowed";
      const byPlace = code === "you-allowed" || code === "self-grant" || code === "re-share" || code === "app-allowed";
      const key = byPlace ? code : `${code}|${o.token}`;
      let q = r.reasons.get(key);
      if (!q) r.reasons.set(key, (q = { code, token: o.token, count: zero(), via: new Set(), example: { handle: h, block: g.pos.block, tx: g.pos.hash }, last }));
      q.count[o.type]++;
      if (code === "re-share" || code === "app-allowed" || code === "probable-payer") q.via.add(from);
    }
  }
  const text = (r: Group, account: Addr): string => {
    if (held.has(account)) return `It is the contract of another token you have used or received (${sym(account)}), and it can read ${values(r.count)}. That is normal if you used the two together. If you do not know this token, look closer.`;
    return how(r);
  };
  const how = (r: Group): string => {
    const n = values(r.count);
    const via = [...r.via];
    const who = via.length === 1 ? show(via[0]!) : via.every((v) => contracts.has(v)) ? `${via.length} contracts` : `${via.length} accounts`;
    switch (r.code) {
      case "you-allowed":
        return `You gave it permanent access to ${n}. This cannot be undone.`;
      case "self-grant":
        return `It gave itself permanent access to ${n}, using the temporary access it had during a transaction.`;
      case "re-share":
        return `${who} shared ${n} with it.`;
      case "probable-payer":
        return `It put ${sym(r.token)} into the ${via.length === 1 ? `contract that paid you (${who})` : `${via.length} contracts that paid you`} before the payment${via.length === 1 ? "" : "s"}, so it is probably your payer. It can read ${n}. Anyone can send tokens to a contract, so check that you know it.`;
      case "app-allowed":
        return `${who} gave it access to ${n} that ${via.length === 1 ? "it" : "they"} also gave you.`;
      case "observer":
        return `It is your observer on ${sym(r.token)} and keeps permanent access to ${n}.`;
      case "past-observer":
        return `It was your observer on ${sym(r.token)} until block ${r.last!.block}, and still reads ${n} from that time.`;
      case "operator":
        return `It is or was your operator on ${sym(r.token)}, and the token let it read ${n}. That happens when an operator moves tokens.`;
      case "other-side-operator":
        return `It is or was the operator of the other side of your ${sym(r.token)} transfers, and the token let it read ${n}.`;
      case "other-side-observer":
        return `It observes the other side of your ${sym(r.token)} transfers, which lets it read ${n}.`;
      case "token-allowed":
        return `The token ${sym(r.token)} gave it access to ${n}.`;
    }
  };
  const permanentAccess: Reader[] = [...readers]
    .map(([a, r]) => ({
      account: show(a),
      kind: kind(a),
      level: (r.reasons.size ? "REVIEW" : "EXPECTED") as Level,
      roles: [...r.roles].sort(),
      expected: r.expected,
      review: r.review,
      currentBalanceOf: [...r.current].sort(),
      reasons: [...r.reasons.values()].map((q) => ({ code: q.code, text: text(q, a), count: q.count, via: [...q.via].map(show).sort(), example: q.example })),
    }))
    .sort((x, y) => (x.level === y.level ? total(y.review) - total(x.review) || (x.account < y.account ? -1 : 1) : x.level === "REVIEW" ? -1 : 1));

  // What anyone can read
  const pub = zero();
  const pubReasons = new Map<string, { text: string; count: number; example: Example }>();
  for (const [h, o] of own) {
    const p = s.public.get(h);
    if (!p) continue;
    pub[o.type]++;
    const burned = o.parties.has(NONE);
    const t = p.caller === holder ? "You made it public." : p.caller === o.token && burned ? `Unwrapping or burning ${sym(o.token)} publishes the amount.` : p.caller === o.token ? `The token ${sym(o.token)} published it.` : `${show(p.caller)} made it public.`;
    const q = pubReasons.get(t) ?? { text: t, count: 0, example: { handle: h, block: p.pos.block, tx: p.pos.hash } };
    q.count++;
    pubReasons.set(t, q);
  }

  const sortD = (x: Delegate, y: Delegate) => (x.account < y.account ? -1 : x.account > y.account ? 1 : x.scope < y.scope ? -1 : 1);
  for (const list of [canMove, canMoveLater, observers]) list.sort((x, y) => (x.account < y.account ? -1 : x.account > y.account ? 1 : x.token < y.token ? -1 : 1));
  const tokenLevelReaders = tokens.map((t) => ({ token: show(t), symbol: sym(t), readers: byToken.get(t)!.sort(sortD) }));
  const move = new Set(canMove.map((m) => m.account));
  const later = new Set(canMoveLater.map((m) => m.account));
  const watch = new Set(observers.map((o) => o.account));
  const reads = [
    ...[...delegates, ...viaOthers, ...tokenLevelReaders.flatMap((t) => t.readers)].map((d) => ({ account: d.account, count: d.count, current: d.currentBalanceOf.length > 0 })),
    ...permanentAccess.filter((r) => r.level === "REVIEW").map((r) => ({ account: r.account, count: r.review, current: r.currentBalanceOf.length > 0 })),
  ];
  const who = (f: (r: (typeof reads)[number]) => boolean) => new Set(reads.filter(f).map((r) => r.account));
  const payments = who((r) => r.count.amounts + r.count.balances > 0);
  const appOnly = [...who((r) => r.count.appValues > 0)].filter((a) => !payments.has(a));
  const nothing = [...who(() => true)].filter((a) => !payments.has(a) && !appOnly.includes(a));
  const counts: Summary = {
    needReview: new Set([...move, ...later, ...watch, ...who(() => true)]).size,
    canMove: move.size,
    canMoveLater: later.size,
    canReadPayments: payments.size,
    canReadCurrentBalance: who((r) => r.current).size,
    canReadOnlyAppValues: appOnly.length,
    canReadNothingYet: nothing.length,
    willRead: [...watch].filter((a) => !payments.has(a)).length,
    expectedAccounts: permanentAccess.filter((r) => r.level === "EXPECTED").length,
    publicValues: pub,
    sharedValues: {
      values: [...shared.values()].reduce((n, x) => n + x, 0),
      apps: [...shared.keys()].filter((a) => a !== holder).sort((x, y) => shared.get(y)! - shared.get(x)! || (x < y ? -1 : 1)).map(show),
      selfGranted: shared.get(holder) ?? 0,
    },
    mayBeOlder: unsure.size,
    totalsDisclosed: { totals: totals.size, auditors: permanentAccess.filter((r) => r.roles.includes("the auditor of a total you disclosed")).map((r) => r.account).sort() },
    movable: [...canMove.reduce((n, m) => n.set(m.token, (n.get(m.token) ?? 0) + 1), new Map<string, number>())].map(([token, accounts]) => ({ token, accounts })).sort((x, y) => y.accounts - x.accounts || (x.token < y.token ? -1 : 1)),
    unclear: [...named].filter((t) => s.malformed.has(t)).map(sym).sort(),
  };
  return {
    holder: show(holder),
    tokens: tokens.map((t) => ({ token: show(t), symbol: sym(t), amounts: held.get(t)!.amounts, balances: held.get(t)!.balances, observer: observerNow(t) && show(observerNow(t)!) })),
    canMove,
    canMoveLater,
    observers,
    delegates: delegates.sort(sortD),
    tokenLevelReaders,
    delegatesOfOthers: viaOthers.sort(sortD),
    permanentAccess,
    public: { count: pub, reasons: [...pubReasons.values()].sort((x, y) => (x.text < y.text ? -1 : 1)) },
    apps: [...new Set([...apps.keys(), ...shared.keys()])].map((a) => ({ app: show(a), kind: kind(a), yours: apps.get(a) ?? 0, shared: shared.get(a) ?? 0 })).sort((x, y) => y.yours + y.shared - x.yours - x.shared || (x.app < y.app ? -1 : 1)),
    notCounted: { expiredOperators, endedDelegations, transfersWithAmountsUnknownToTheAcl: unknown, transfersTheHolderCannotRead: unreadable },
    summary: { ...counts, conclusion: conclusion(counts, tokens.length > 0) },
  };
}

const list = (all: string[]) => (all.length <= 3 ? all.join(", ").replace(/, ([^,]*)$/, " and $1") : `${all.slice(0, 3).join(", ")} and ${all.length - 3} more`);
const at = (p: Pos) => ({ block: p.block, tx: p.hash });

/** What is said about values that may belong to somebody else. Empty when there are none. */
function sharedText({ values: all, apps, selfGranted }: Summary["sharedValues"]): string {
  const given = all - selfGranted;
  const list = apps.length <= 2 ? apps.join(" and ") : `${apps.slice(0, 2).join(", ")} and ${apps.length - 2} more, listed under "apps"`;
  const parts = [given ? `You can also read ${plural(given, "value")} that ${plural(apps.length, "app")} gave to another account first: ${list}.` : "", selfGranted ? `This address also gave itself access to ${plural(selfGranted, "value")}.` : ""].filter(Boolean);
  return parts.length ? ` ${parts.join(" ")} Heimdall cannot tell whose ${all === 1 ? "it is, so it is" : "they are, so they are"} not in the count.` : "";
}

/**
 * The one line a person reads first. It never says "your amounts" about values that an app made, and never "only you"
 * when the address can read values that may be somebody else's.
 */
export function conclusion(c: Summary, hasTokens: boolean): string {
  const p = c.publicValues;
  const kinds = [p.amounts ? plural(p.amounts, "transfer amount") : "", p.balances ? plural(p.balances, "balance") : "", p.appValues ? plural(p.appValues, "app value") : ""].filter(Boolean);
  const n = c.mayBeOlder;
  const unclear = c.unclear.length ? ` Some events of ${list(c.unclear)} cannot be read, so a permission on ${c.unclear.length === 1 ? "it" : "them"} may be missing here.` : "";
  const others = sharedText(c.sharedValues) + unclear + (n ? ` ${plural(n, "value")} reached you after the saved history ends and may be older than that. Whoever could read ${n === 1 ? "it" : "them"} before appears after the next refresh.` : "");
  const none = hasTokens || c.canMove || c.canReadPayments ? "" : "You hold no confidential token that we know of. ";
  if (!hasTokens && !c.needReview) return others ? `No transfer or balance on this chain is known to be yours.${others}` : "This address has no confidential token history on this chain.";
  const t = c.totalsDisclosed;
  const told = t.totals ? ` You disclosed ${plural(t.totals, "total")} to ${plural(t.auditors.length, "auditor")}.` : "";
  const open = `${kinds.length ? ` Public for everyone: ${kinds.join(", ")}.` : ""}${told}${others}`;
  if (!c.needReview && others) return `Nothing needs review among the values known to be yours.${open}`;
  if (!c.needReview) return `Nothing needs review: only you, each token for its own values, the other side of each transfer and the apps you used have access.${open}`;
  const parts = [
    c.canMove ? `${c.canMove} can move ${c.movable.some((m) => m.accounts !== c.canMove) ? "some of " : ""}your tokens${c.movable.some((m) => m.accounts !== c.canMove) ? ` (${list(c.movable.map((m) => `${m.accounts} ${m.token}`))})` : ""}` : "",
    c.canMoveLater ? `${c.canMoveLater} can move tokens you receive later` : "",
    c.canReadPayments ? `${c.canReadPayments} can read some of your transfers or balances${c.canReadCurrentBalance ? ` (${c.canReadCurrentBalance} of them a current balance)` : ""}` : "",
    c.canReadOnlyAppValues ? `${c.canReadOnlyAppValues} can read only values that apps made for you, none of them known to be a transfer or a balance` : "",
    c.canReadNothingYet ? `${c.canReadNothingYet} can read nothing yet but has standing permission` : "",
    c.willRead ? `${c.willRead} will read every new payment, as your observer` : "",
  ].filter(Boolean);
  return `${none}${plural(c.needReview, "account needs", "accounts need")} review: ${parts.join(", ")}.${open}`;
}
