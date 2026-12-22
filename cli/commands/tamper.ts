import { describe, low, toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import type { Tape } from "../core/tape.js";
import { scope } from "../core/verify.js";
import { UsageError } from "../lib/env.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";

export const TAMPER_KINDS = ["drop", "alter", "duplicate", "reorder"] as const;
export type TamperKind = (typeof TAMPER_KINDS)[number];

const flip = (hex: Hex): Hex => `${hex.slice(0, -1)}${hex.endsWith("0") ? "1" : "0"}` as Hex;

/**
 * A copy of the tape with one of the holder's own grants changed, to show that `verify` notices. The saved files are
 * not touched. The event is the middle one of all grants on the holder's values, so the choice can be reproduced.
 */
export function tamper(tape: Tape, address: string, kind: string): { tape: Tape; event: string; other: string | null } {
  if (!TAMPER_KINDS.includes(kind as TamperKind)) throw new UsageError(`--tamper must be one of ${TAMPER_KINDS.join(", ")}`);
  const state = reduce(tape.logs.map(toEvent), tape.manifest.pinned.block);
  const handles = new Set<string>(scope(state, low(address)).handles);
  const mine: number[] = [];
  tape.logs.forEach((l, i) => {
    const e = toEvent(l);
    if (e.kind === "allow" && handles.has(e.handle)) mine.push(i);
  });
  const i = mine[Math.floor(mine.length / 2)];
  if (i === undefined || i + 1 >= tape.logs.length) throw new UsageError("this address has no event to tamper with");
  const logs = [...tape.logs];
  const l = logs[i] as SlimLog;
  const next = logs[i + 1] as SlimLog;
  if (kind === "drop") logs.splice(i, 1);
  else if (kind === "duplicate") logs.splice(i, 0, l);
  else if (kind === "reorder") [logs[i], logs[i + 1]] = [next, l];
  else logs[i] = [l[0], l[1], l[2], l[3], l[4], l[5], flip(l[6])];
  return { tape: { ...tape, logs }, event: describe(toEvent(l)), other: kind === "reorder" ? describe(toEvent(next)) : null };
}
