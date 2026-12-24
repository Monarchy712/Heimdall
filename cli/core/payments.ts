import { WILDCARD } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import { low, type Addr } from "./events.js";
import type { DelegationPeriod, Grant, State, Transfer } from "./reducer.js";

const NONE: Addr = `0x${"0".repeat(40)}`;
export interface Payment {
  /** unique within a history: transaction and log index */
  id: string;
  block: number;
  tx: Hex;
  kind: "received" | "sent" | "to itself" | "minted" | "burned";
  other: Addr | null;
  token: Addr;
  /** the encrypted amount */
  amount: Hex;
}
/** Every transfer of an account, the newest first. */
export function paymentsOf(s: State, account: string): Payment[] {
  const me = low(account) as Addr;
  const one = (t: Transfer): Payment => {
    const kind = t.from === NONE ? "minted" : t.to === NONE ? "burned" : t.from === t.to ? "to itself" : t.to === me ? "received" : "sent";
    const other = kind === "received" ? t.from : kind === "sent" ? t.to : null;
    return { id: `${t.pos.hash}-${t.pos.log}`, block: t.pos.block, tx: t.pos.hash, kind, other, token: t.token, amount: t.amount };
  };
  return (s.transfers.get(me) ?? []).map(one).reverse();
}

/** How an account would ask for one of the holder's amounts: with its own access, or as the holder's delegate. */
export function wayToRead(s: State, holder: string, account: string, amount: Hex): "as the holder" | "with its own access" | "as a delegate" {
  if (low(holder) === low(account)) return "as the holder";
  return s.grants.get(amount)?.has(low(account) as Addr) ? "with its own access" : "as a delegate";
}

const opens = (d: DelegationPeriod, g: ReadonlyMap<Addr, Grant>, token: Addr, timestamp: number) =>
  !d.to && d.expiry > BigInt(timestamp) && g.has(d.delegator) && (d.contract === low(WILDCARD) || d.contract === token);
/** For whom an account has to ask, if it reads this amount as a delegate: the holder if it can, otherwise the other side of the payment. */
export function delegatorFor(s: State, holder: string, account: string, p: Pick<Payment, "amount" | "token">, timestamp: number): Addr {
  const g = s.grants.get(p.amount);
  const by = g ? (s.delegationPeriods.get(low(account) as Addr) ?? []).filter((d) => opens(d, g, p.token, timestamp)).map((d) => d.delegator) : [];
  return by.includes(low(holder) as Addr) || !by.length ? (low(holder) as Addr) : by[0]!;
}

/**
 * Whether the access list lets an account read an amount at this time: with its own access, or as a delegate of somebody
 * who has it, for a contract that has it too (ADR-004). A hint for the reader; Zama's SDK and relayer decide.
 */
export function mayRead(s: State, account: string, p: Pick<Payment, "amount" | "token">, timestamp: number): boolean {
  const me = low(account) as Addr;
  const g = s.grants.get(p.amount);
  if (!g?.has(p.token)) return false;
  if (g.has(me)) return true;
  return (s.delegationPeriods.get(me) ?? []).some((d) => opens(d, g, p.token, timestamp));
}
