import type { Addr, Ev } from "../core/events.js";
import type { Meta } from "../core/tape.js";
import { WILDCARD } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";

/** Short names for test addresses and handles. */
const byte = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0");
export const A = (name: string): Addr => (name === "0" ? `0x${"0".repeat(40)}` : name === "*" ? (WILDCARD.toLowerCase() as Addr) : `0x${byte(name).repeat(5)}`);
export const H = (name: string): Hex => `0x${byte("h" + name).repeat(8)}`;
export const FOREVER = 2n ** 64n - 1n;

/** Writes a small history the way real contracts do: every call is one transaction in its own block. */
export class World {
  events: Ev[] = [];
  block = 1_000;
  private log = 0;
  private counters = new Map<string, { n: bigint; x: bigint }>();

  tx(f: (w: World) => void) {
    this.block++;
    this.log = 0;
    f(this);
    return this;
  }
  private push(e: Record<string, unknown>) {
    this.events.push({ block: this.block, tx: 0, log: this.log++, hash: `0x${this.block.toString(16).padStart(64, "0")}`, ...e } as Ev);
    return this;
  }
  allow(caller: string, account: string, handle: string) {
    return this.push({ kind: "allow", caller: A(caller), account: A(account), handle: H(handle) });
  }
  open(caller: string, ...handles: string[]) {
    return this.push({ kind: "public", caller: A(caller), handles: handles.map(H) });
  }
  delegate(delegator: string, delegate: string, contract: string, expiry: bigint) {
    const k = [delegator, delegate, contract].join();
    const c = this.counters.get(k) ?? { n: 0n, x: 0n };
    this.counters.set(k, { n: c.n + 1n, x: expiry });
    const base = { delegator: A(delegator), delegate: A(delegate), contract: A(contract), counter: c.n + 1n, oldExpiry: c.x };
    return this.push(expiry ? { kind: "delegate", ...base, newExpiry: expiry } : { kind: "revoke", ...base });
  }
  operator(token: string, holder: string, operator: string, until: number, limit: string | null = null) {
    return this.push({ kind: "operator", token: A(token), layout: limit ? 2 : 1, holder: A(holder), operator: A(operator), until, limit: limit && H(limit) });
  }
  observer(token: string, account: string, previous: string, current: string) {
    return this.push({ kind: "observer", token: A(token), account: A(account), previous: A(previous), current: A(current) });
  }
  transferEvent(token: string, from: string, to: string, amount: string) {
    return this.push({ kind: "transfer", token: A(token), layout: 1, from: A(from), to: A(to), amount: H(amount) });
  }
  /** What OpenZeppelin's _update emits: new balances, the amount for both sides, then the event. */
  transfer(token: string, from: string, to: string, amount: string, extra?: (w: World) => void) {
    return this.tx((w) => {
      for (const p of [from, to]) if (p !== "0") w.allow(token, token, `${p}:${amount}`).allow(token, p, `${p}:${amount}`);
      for (const p of [from, to]) if (p !== "0") w.allow(token, p, amount);
      w.allow(token, token, amount).transferEvent(token, from, to, amount);
      extra?.(w);
    });
  }
}

export const meta = (contracts: string[], tokens: string[] = ["T"]): Meta => ({ contracts: contracts.map(A), tokens: Object.fromEntries(tokens.map((t) => [A(t), { symbol: t, decimals: 6 }])) });
