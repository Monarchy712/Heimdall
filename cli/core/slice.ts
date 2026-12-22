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
 */
export interface HolderFile {
  format: 1;
  holder: Addr;
  /** the whole saved history that this was cut from, not this file */
  asOf: Basis;
  meta: Meta;
  labels: Labels;
  logs: SlimLog[];
}

/** `logs[i]` must be the raw form of `events[i]`, and `s` the state after all of them. */
export function holderFile(s: State, logs: SlimLog[], events: Ev[], holderInput: string, asOf: Basis, meta: Meta, labels: Labels): HolderFile {
  const holder = low(holderInput);
  const contracts = new Set(meta.contracts);
  const mine = s.transfers.get(holder) ?? [];
  // Every handle the holder can read, plus the amounts of its transfers that it cannot read: those are counted.
  const handles = new Set<Hex>([...(s.handlesOf.get(holder) ?? []), ...mine.map((t) => t.amount)]);
  // Both sides of its transfers: their operators and observers explain why an account got access.
  const sides = new Set<Addr>([holder, ...mine.flatMap((t) => [t.from, t.to])]);
  // Contracts that paid the holder, per token: whoever sent the token there first is probably the payer.
  const paidBy = new Set<string>();
  for (const o of ownValues(s, holder, contracts).own.values()) for (const t of o.transfers ?? []) if (t.to === holder && contracts.has(t.from)) paidBy.add(`${t.token}|${t.from}`);
  const funded = new Set<string>();

  const keep = (e: Ev): boolean => {
    switch (e.kind) {
      case "allow":
        return handles.has(e.handle);
      case "public":
        return e.handles.some((h) => handles.has(h));
      case "delegate":
      case "revoke":
        return true;
      case "transfer": {
        if (e.from === holder || e.to === holder) return true;
        const key = `${e.token}|${e.to}`;
        if (!paidBy.has(key) || funded.has(`${key}|${e.from}`)) return false;
        funded.add(`${key}|${e.from}`); // only the first one matters
        return true;
      }
      case "operator":
        return sides.has(e.holder);
      case "observer":
        return sides.has(e.account);
      default:
        return false;
    }
  };
  const kept = logs.filter((_, i) => keep(events[i]!));
  const named = JSON.stringify(kept).toLowerCase();
  // An address is a whole topic or data word, so it follows 24 zeros there. The emitter stands alone.
  const isNamed = (a: string) => named.includes(a.slice(2));
  return {
    format: 1,
    holder,
    asOf,
    meta: { contracts: meta.contracts.filter(isNamed), tokens: Object.fromEntries(Object.entries(meta.tokens).filter(([a]) => isNamed(a))) },
    labels: Object.fromEntries(Object.entries(labels).filter(([a]) => a === holder || isNamed(a))),
    logs: kept,
  };
}
