import { isAddress } from "viem";
import { low, toEvent, type Ev } from "../core/events.js";
import { exposure, type Exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { readTape, TapeError, type Tape } from "../core/tape.js";
import { canonicalHash } from "../lib/canonical.js";
import { UsageError } from "../lib/env.js";
import { readLabels, type Labels } from "../lib/labels.js";
import type { Hex } from "../lib/rpc.js";
import { VERSION } from "../version.js";

export interface Basis {
  chainId: number;
  block: number;
  blockHash: Hex;
  timestamp: number;
  tapeSha256: string;
  metaSha256: string;
  events: number;
}
export interface ScanReport extends Exposure {
  tool: string;
  asOf: Basis;
  /** names of our own accounts in this report. Never presented as found in the wild (ADR-007) */
  labels?: Labels;
  hashes: { report: Hex };
}

export const basis = (t: Tape): Basis => ({
  chainId: t.manifest.chainId,
  block: t.manifest.pinned.block,
  blockHash: t.manifest.pinned.hash,
  timestamp: t.manifest.pinned.timestamp,
  tapeSha256: t.manifest.sha256,
  metaSha256: t.manifest.meta.sha256,
  events: t.manifest.events,
});

export function requireAddress(a: string): void {
  if (!isAddress(a, { strict: false })) throw new UsageError(`${a} is not an address`);
}

/** The exposure map from the tape alone: no RPC, so a fresh clone gets the same report and the same hash. */
export function scan(address: string, tape: Tape = readTape(), events: Ev[] = tape.logs.map(toEvent), labels: Labels = readLabels()): ScanReport {
  requireAddress(address);
  const state = reduce(events, tape.manifest.pinned.block);
  const p = state.problems[0];
  if (p) throw new TapeError(`the event list is not a possible history: ${p.event}: ${p.detail}`);
  const e = exposure(state, address, tape.manifest.pinned.timestamp, tape.meta);
  const text = JSON.stringify(e).toLowerCase();
  const ours = Object.fromEntries(Object.entries(labels).filter(([a]) => text.includes(a)));
  const note = labels[low(address)]?.note;
  if (note) e.summary.conclusion = `${note === "seeded demo" ? "Seeded demo treasury" : note[0]!.toUpperCase() + note.slice(1)}. ${e.summary.conclusion}`;
  const report = { tool: `heimdall-fhe ${VERSION}`, asOf: basis(tape), ...(Object.keys(ours).length ? { labels: ours } : {}), ...e };
  return { ...report, hashes: { report: canonicalHash(report) } };
}
