import { before, describe, type Addr, type Ev, type Pos } from "./events.js";
import type { Hex } from "../lib/rpc.js";

export interface Grant {
  caller: Addr;
  pos: Pos;
}
export interface Delegation {
  delegator: Addr;
  delegate: Addr;
  contract: Addr;
  /** Unix seconds; 0 when revoked */
  expiry: bigint;
  counter: bigint;
  pos: Pos;
}
/** One stretch of time in which a delegation was given. It ends at `to` or in the second `expiry`, whichever is first. */
export interface DelegationPeriod {
  delegator: Addr;
  delegate: Addr;
  contract: Addr;
  from: Pos;
  /** the revoke or the change that replaced it; null while nothing has */
  to: Pos | null;
  expiry: bigint;
}
export interface Operator {
  token: Addr;
  holder: Addr;
  operator: Addr;
  until: number;
  limit: Hex | null;
  layout: 1 | 2;
  pos: Pos;
}
export interface Transfer {
  token: Addr;
  from: Addr;
  to: Addr;
  amount: Hex;
  layout: 1 | 2;
  pos: Pos;
}
export interface ObserverPeriod {
  token: Addr;
  account: Addr;
  observer: Addr;
  from: Pos;
  /** null while the observer is still set */
  to: Pos | null;
}

/** Something in the event list that cannot be true of an intact history. Any problem makes `scan` and `verify` fail. */
export interface Problem {
  code: "order" | "duplicate" | "delegation-chain";
  event: string;
  detail: string;
}

/** Everything the event list says, at one block. */
export interface State {
  /** last block included */
  block: number;
  events: number;
  /** handle -> account -> the first grant */
  grants: Map<Hex, Map<Addr, Grant>>;
  /** account -> the handles it is allowed on, in the order they were granted */
  handlesOf: Map<Addr, Hex[]>;
  public: Map<Hex, Grant>;
  /** key: delegator|delegate|contract */
  delegations: Map<string, Delegation>;
  /** every delegation there ever was, by delegate, ended ones included */
  delegationPeriods: Map<Addr, DelegationPeriod[]>;
  /** key: token|holder|operator */
  operators: Map<string, Operator>;
  /** every encrypted limit an operator ever had, with whose it was */
  limits: Map<Hex, { token: Addr; holder: Addr; operator: Addr }>;
  /** account -> its transfers, on either side */
  transfers: Map<Addr, Transfer[]>;
  observers: ObserverPeriod[];
  denied: Set<Addr>;
  /** every account ever named by an ACL event */
  accounts: Set<Addr>;
  /** token look-alike events that do not decode, per contract */
  malformed: Map<Addr, number>;
  problems: Problem[];
}

const NONE: Addr = `0x${"0".repeat(40)}`;
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
};

/**
 * Pure function from ordered events to the state at `block`. No RPC, clock or randomness, so the same events always give
 * the same state. It checks what an intact history must satisfy, and records each violation with the event it concerns:
 *   - positions strictly increase;
 *   - each delegation event continues the previous one for the same (delegator, delegate, contract): the ACL numbers them
 *     and repeats the previous expiry, so a missing or altered one shows without asking the chain.
 */
export function reduce(events: Iterable<Ev>, block = Number.MAX_SAFE_INTEGER): State {
  const s: State = {
    block,
    events: 0,
    grants: new Map(),
    handlesOf: new Map(),
    public: new Map(),
    delegations: new Map(),
    delegationPeriods: new Map(),
    operators: new Map(),
    limits: new Map(),
    transfers: new Map(),
    observers: [],
    denied: new Set(),
    accounts: new Set(),
    malformed: new Map(),
    problems: [],
  };
  let last: Ev | null = null;
  for (const e of events) {
    if (e.block > block) break;
    if (last && before(last, e) >= 0) problem(s, last, e);
    last = e;
    s.events++;
    apply(s, e);
  }
  return s;
}

function problem(s: State, last: Ev, e: Ev) {
  const same = before(last, e) === 0;
  s.problems.push({
    code: same ? "duplicate" : "order",
    event: describe(e),
    detail: same ? "the event list holds this event twice" : `listed after block ${last.block}, log ${last.log}, which comes later in the chain`,
  });
}

function apply(s: State, e: Ev): void {
  const pos: Pos = { block: e.block, tx: e.tx, log: e.log, hash: e.hash };
  switch (e.kind) {
    case "allow": {
      s.accounts.add(e.caller).add(e.account);
      let g = s.grants.get(e.handle);
      if (!g) s.grants.set(e.handle, (g = new Map()));
      if (!g.has(e.account)) {
        // A repeated grant changes nothing on chain, so the first one is kept as the origin.
        g.set(e.account, { caller: e.caller, pos });
        push(s.handlesOf, e.account, e.handle);
      }
      return;
    }
    case "public":
      s.accounts.add(e.caller);
      for (const h of e.handles) if (!s.public.has(h)) s.public.set(h, { caller: e.caller, pos });
      return;
    case "delegate":
    case "revoke": {
      s.accounts.add(e.delegator).add(e.delegate);
      const key = `${e.delegator}|${e.delegate}|${e.contract}`;
      const old = s.delegations.get(key);
      const counter = (old?.counter ?? 0n) + 1n;
      const expiry = old?.expiry ?? 0n;
      if (e.counter !== counter || e.oldExpiry !== expiry)
        s.problems.push({ code: "delegation-chain", event: describe(e), detail: `it is change number ${e.counter} from expiry ${e.oldExpiry}, but the list before it gives number ${counter} from expiry ${expiry}: an earlier event is missing or altered` });
      s.delegations.set(key, { delegator: e.delegator, delegate: e.delegate, contract: e.contract, expiry: e.kind === "delegate" ? e.newExpiry : 0n, counter: e.counter, pos });
      const open = s.delegationPeriods.get(e.delegate)?.find((p) => p.delegator === e.delegator && p.contract === e.contract && !p.to);
      if (open) open.to = pos;
      if (e.kind === "delegate") push(s.delegationPeriods, e.delegate, { delegator: e.delegator, delegate: e.delegate, contract: e.contract, from: pos, to: null, expiry: e.newExpiry });
      return;
    }
    case "deny":
      if (e.denied) s.denied.add(e.account);
      else s.denied.delete(e.account);
      return;
    case "transfer": {
      const t: Transfer = { token: e.token, from: e.from, to: e.to, amount: e.amount, layout: e.layout, pos };
      push(s.transfers, e.from, t);
      if (e.to !== e.from) push(s.transfers, e.to, t);
      return;
    }
    case "operator":
      s.operators.set(`${e.token}|${e.holder}|${e.operator}`, { token: e.token, holder: e.holder, operator: e.operator, until: e.until, limit: e.limit, layout: e.layout, pos });
      if (e.limit) s.limits.set(e.limit, { token: e.token, holder: e.holder, operator: e.operator });
      return;
    case "observer": {
      const open = s.observers.find((o) => o.token === e.token && o.account === e.account && !o.to);
      if (open) open.to = pos;
      if (e.current !== NONE) s.observers.push({ token: e.token, account: e.account, observer: e.current, from: pos, to: null });
      return;
    }
    case "malformed":
      s.malformed.set(e.token, (s.malformed.get(e.token) ?? 0) + 1);
      return;
    case "admin":
      return;
  }
}
