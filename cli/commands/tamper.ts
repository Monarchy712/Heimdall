import { describe, low, toEvent, type Ev } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import type { Tape } from "../core/tape.js";
import { scope } from "../core/verify.js";
import { UsageError } from "../lib/env.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";

export const TAMPER_KINDS = ["drop", "alter", "duplicate", "reorder"] as const;
export type TamperKind = (typeof TAMPER_KINDS)[number];

/** Which kinds of event can be chosen, and whether one concerns the holder. */
type Concern = { holder: string; handles: Set<string> };
const CONCERNS: Record<string, (e: Ev, c: Concern) => boolean> = {
  allow: (e, c) => e.kind === "allow" && c.handles.has(e.handle),
  public: (e, c) => e.kind === "public" && e.handles.some((h) => c.handles.has(h)),
  delegate: (e, c) => e.kind === "delegate" && e.delegator === c.holder,
  revoke: (e, c) => e.kind === "revoke" && e.delegator === c.holder,
  operator: (e, c) => e.kind === "operator" && e.holder === c.holder,
  observer: (e, c) => e.kind === "observer" && e.account === c.holder,
  transfer: (e, c) => e.kind === "transfer" && c.handles.has(e.amount) && (e.from === c.holder || e.to === c.holder),
};
export const TAMPER_EVENTS = Object.keys(CONCERNS);

const flip = (hex: Hex): Hex => `${hex.slice(0, -1)}${hex.endsWith("0") ? "1" : "0"}` as Hex;

/**
 * A copy of the tape with one of the holder's own events changed, to show that `verify` notices. The saved files are
 * not touched. The event is the middle one of its kind, so the choice can be reproduced.
 */
export function tamper(tape: Tape, address: string, kind: string, event = "allow"): { tape: Tape; event: string; other: string | null } {
  if (!TAMPER_KINDS.includes(kind as TamperKind)) throw new UsageError(`--tamper must be one of ${TAMPER_KINDS.join(", ")}`);
  const concerns = CONCERNS[event];
  if (!concerns) throw new UsageError(`--event must be one of ${TAMPER_EVENTS.join(", ")}`);
  const events = tape.logs.map(toEvent);
  const sc = scope(reduce(events, tape.manifest.pinned.block), low(address));
  const c: Concern = { holder: low(address), handles: new Set(sc.handles) };
  const mine = events.flatMap((e, i) => (concerns(e, c) ? [i] : []));
  const i = mine[Math.floor(mine.length / 2)];
  if (i === undefined) throw new UsageError(`this address has no ${event} event to tamper with`);
  const logs = [...tape.logs];
  const l = logs[i] as SlimLog;
  const j = i + 1 < logs.length ? i + 1 : i - 1; // the neighbour to swap with
  const next = logs[j] as SlimLog;
  if (kind === "drop") logs.splice(i, 1);
  else if (kind === "duplicate") logs.splice(i, 0, l);
  else if (kind === "reorder") [logs[i], logs[j]] = [next, l];
  else logs[i] = l[6] === "0x" ? [l[0], l[1], l[2], l[3], l[4], [...l[5].slice(0, -1), flip(l[5].at(-1)!)], l[6]] : [l[0], l[1], l[2], l[3], l[4], l[5], flip(l[6])];
  return { tape: { ...tape, logs }, event: describe(toEvent(l)), other: kind === "reorder" ? describe(toEvent(next)) : null };
}
