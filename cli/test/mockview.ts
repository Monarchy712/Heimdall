import type { Addr, Ev } from "../core/events.js";
import type { ChainView } from "../core/verify.js";
import type { Hex } from "../lib/rpc.js";
import { A } from "./world.js";

export const timeOf = (block: number) => 1_000_000 + block;
const ZERO: Hex = `0x${"0".repeat(64)}`;

/** A chain that answers from the true events with plain searches. It shares no code with the reducer on purpose. */
export function mockView(truth: Ev[], contracts: Addr[]): ChainView {
  const upTo = (b: number) => truth.filter((e) => e.block <= b);
  const allowed = (es: Ev[], h: Hex, a: Addr) => es.some((e) => e.kind === "allow" && e.handle === h && e.account === a);
  const expiry = (es: Ev[], d: Addr, g: Addr, c: Addr): bigint => {
    const e = es.filter((x) => (x.kind === "delegate" || x.kind === "revoke") && x.delegator === d && x.delegate === g && x.contract === c).at(-1);
    return e?.kind === "delegate" ? e.newExpiry : 0n;
  };
  return {
    header: async (b) => ({ hash: `0x${b.toString(16).padStart(64, "0")}`, timestamp: timeOf(b) }),
    async matrix(b, handles, accounts) {
      const es = upTo(b);
      return {
        open: Uint8Array.from(handles, (h) => (es.some((e) => e.kind === "public" && e.handles.includes(h)) ? 1 : 0)),
        allowed: Uint8Array.from(handles.flatMap((h) => accounts.map((a) => (allowed(es, h, a) ? 1 : 0)))),
      };
    },
    delegationExpiry: async (b, q) => q.map((k) => expiry(upTo(b), k.delegator, k.delegate, k.contract)),
    handleDelegated: async (b, q) =>
      q.map((k) => {
        const es = upTo(b);
        const live = [k.contract, A("*")].some((c) => expiry(es, k.delegator, k.delegate, c) >= BigInt(timeOf(b)));
        return live && allowed(es, k.handle, k.delegator) && allowed(es, k.handle, k.contract);
      }),
    denied: async (_b, accounts) => accounts.map(() => false),
    operator: async (b, q) =>
      q.map((k) => {
        const e = upTo(b).filter((x) => x.kind === "operator" && x.token === k.token && x.holder === k.holder && x.operator === k.operator).at(-1);
        const active = e?.kind === "operator" && e.until >= timeOf(b);
        return { active, limit: active ? e.limit : null };
      }),
    balance: async (b, q) =>
      q.map(({ token, holder }) => {
        const es = upTo(b);
        const t = es.filter((e) => e.kind === "transfer" && e.token === token && (e.from === holder || e.to === holder)).at(-1);
        if (t?.kind !== "transfer") return ZERO;
        const g = es.find((e) => e.kind === "allow" && e.block === t.block && e.caller === token && e.account === holder && e.handle !== t.amount);
        return g?.kind === "allow" ? g.handle : ZERO;
      }),
    observer: async (b, q) =>
      q.map(({ token, account }) => {
        const e = upTo(b).filter((x) => x.kind === "observer" && x.token === token && x.account === account).at(-1);
        return e?.kind === "observer" ? e.current : A("0");
      }),
    isContract: async (_b, accounts) => accounts.map((a) => contracts.includes(a)),
  };
}
