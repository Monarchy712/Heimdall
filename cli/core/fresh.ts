import { decodeEventLog, toEventSelector, type AbiEvent } from "viem";
import { MADE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import { low, type Addr, type Ev } from "./events.js";
import type { State } from "./reducer.js";

/**
 * A holder's file ends at a snapshot, and new events follow. It holds everything about the values the holder could read by
 * then. A value that reaches the holder only afterwards can still be older, and then somebody may have read it before
 * without the page knowing (P5-A2). So a value counts as new only with proof, and everything else "may be older".
 */
export interface Late {
  handle: Hex;
  /** the transaction of the first new event about it. A value that outlives its transaction is granted in it, so if the value is new it was made here */
  tx: Hex;
}

/** Values that `saved` has nothing about and that concern the holder now: given to it, or the amount of its transfer. */
export function lateValues(saved: State, fresh: Ev[], holderInput: string): Late[] {
  const holder = low(holderInput);
  const first = new Map<Hex, Hex>();
  const mine = new Set<Hex>();
  const see = (h: Hex, tx: Hex, isMine: boolean) => {
    if (saved.grants.has(h) || saved.public.has(h)) return;
    if (!first.has(h)) first.set(h, tx);
    if (isMine) mine.add(h);
  };
  for (const e of fresh) {
    if (e.kind === "allow") see(e.handle, e.hash, e.account === holder);
    else if (e.kind === "public") for (const h of e.handles) see(h, e.hash, false);
    else if (e.kind === "transfer" && (e.from === holder || e.to === holder)) see(e.amount, e.hash, true);
  }
  return [...mine].map((handle) => ({ handle, tx: first.get(handle)! }));
}

const EXECUTOR: Addr = low(CHAIN.executor);
const MADE = new Set(MADE_ABI.map((e) => toEventSelector(e as AbiEvent)));

/** The values that one transaction made, from the logs of its receipt. Only the executor's own events count. */
export function madeIn(logs: Pick<{ address: Hex; topics: Hex[]; data: Hex }, "address" | "topics" | "data">[]): Set<Hex> {
  const out = new Set<Hex>();
  for (const l of logs) {
    if (low(l.address) !== EXECUTOR || !MADE.has(l.topics[0]!)) continue;
    const e = decodeEventLog({ abi: MADE_ABI, topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true });
    out.add(low(e.args.result));
  }
  return out;
}

/** Late values without proof. `made` holds what each transaction made; one that could not be read is simply not in it. */
export const mayBeOlder = (late: Late[], made: ReadonlyMap<Hex, ReadonlySet<Hex>>): Set<Hex> => new Set(late.filter((l) => !made.get(l.tx)?.has(l.handle)).map((l) => l.handle));

