import { encodeAbiParameters } from "viem";
import { low, type Addr, type Ev } from "../core/events.js";
import type { Meta, Tape } from "../core/tape.js";
import { TOPIC, UNLIMITED } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";

/** Short names for test addresses and handles. */
const byte = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0");
export const A = (name: string): Addr => (name.startsWith("0x") ? (name as Addr) : name === "0" ? `0x${"0".repeat(40)}` : name === "*" ? (WILDCARD.toLowerCase() as Addr) : `0x${byte(name).repeat(5)}`);
export const H = (name: string): Hex => (/^0x[0-9a-f]{64}$/.test(name) ? (name as Hex) : `0x${byte("h" + name).repeat(8)}`);
/** The same, but shaped like a real encrypted uint64 of chain 97. Zama's SDK reads the chain and the type from it. */
export const E = (name: string): Hex => `${H(name).slice(0, 44)}ff00000000000000610500` as Hex;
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
    const k = [delegator, delegate, contract].map(A).join();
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

const word = (a: string): Hex => `0x${a.slice(2).padStart(64, "0")}`;
const pack = (types: string[], v: unknown[]): Hex => encodeAbiParameters(types.map((type) => ({ type })), v as never);

/** The raw log a real contract would have emitted, so that tests go through the real decoder. */
export function encode(e: Ev): SlimLog {
  const at = (emitter: string, topics: Hex[], data: Hex): SlimLog => [e.block, e.tx, e.log, e.hash, emitter as Hex, topics, data];
  const acl = CHAIN.acl.toLowerCase();
  switch (e.kind) {
    case "allow":
      return at(acl, [TOPIC.ALLOWED, word(e.caller), word(e.account)], e.handle);
    case "public":
      return at(acl, [TOPIC.ALLOWED_FOR_DECRYPTION, word(e.caller)], pack(["bytes32[]"], [e.handles]));
    case "delegate":
      return at(acl, [TOPIC.DELEGATED, word(e.delegator), word(e.delegate)], pack(["address", "uint64", "uint64", "uint64"], [e.contract, e.counter, e.oldExpiry, e.newExpiry]));
    case "revoke":
      return at(acl, [TOPIC.REVOKED, word(e.delegator), word(e.delegate)], pack(["address", "uint64", "uint64"], [e.contract, e.counter, e.oldExpiry]));
    case "transfer":
      return at(e.token, [TOPIC.TRANSFER_V1, word(e.from), word(e.to), e.amount], "0x");
    case "operator":
      return e.layout === 1
        ? at(e.token, [TOPIC.OPERATOR_V1, word(e.holder), word(e.operator)], pack(["uint48"], [e.until]))
        : at(e.token, [TOPIC.OPERATOR_V2, word(e.holder), word(e.operator)], pack(["uint48", "bytes32"], [e.until, e.limit ?? UNLIMITED]));
    case "observer":
      return at(e.token, [TOPIC.OBSERVER_SET], pack(["address", "address", "address"], [e.account, e.previous, e.current]));
    default:
      throw new Error(`no encoder for ${e.kind}`);
  }
}

/** A tape object in memory, pinned at `block`. */
export function tapeOf(logs: SlimLog[], block: number, m: Meta): Tape {
  const mine = logs.filter((l) => l[0] <= block);
  const pinned = { block, hash: `0x${block.toString(16).padStart(64, "0")}` as Hex, timestamp: 1_000_000 + block };
  return { logs: mine, meta: m, manifest: { format: 1, chainId: 97, acl: low(CHAIN.acl), fromBlock: 1_001, pinned, events: mine.length, sha256: "x", meta: { file: "", sha256: "" }, segments: [], builtFrom: "builder" } };
}
