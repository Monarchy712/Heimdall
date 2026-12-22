import { exposure, type Exposure } from "./exposure.js";
import { low, type Ev } from "./events.js";
import { reduce, type State } from "./reducer.js";
import type { Meta } from "./tape.js";
import { canonicalHash } from "../lib/canonical.js";
import type { Labels } from "../lib/labels.js";
import type { Hex } from "../lib/rpc.js";
import { VERSION } from "../version.js";

/** Where the events of a report come from. A report names the whole saved history, also when it needed a part of it. */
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

/** The event list cannot be the history of an intact chain. */
export class HistoryProblem extends Error {}

/**
 * The scan report from events that are already in memory. Pure, so the command line and the browser make the same report
 * with the same hash. `events` must hold everything that concerns the holder up to the block of `asOf`.
 */
export function scanReport(address: string, events: Iterable<Ev>, meta: Meta, asOf: Basis, labels: Labels = {}): ScanReport {
  return reportOf(reduce(events, asOf.block), address, meta, asOf, labels);
}
/** The same from a state that holds all of these events, for many addresses of one history. */
export function reportOf(state: State, address: string, meta: Meta, asOf: Basis, labels: Labels = {}): ScanReport {
  const p = state.problems[0];
  if (p) throw new HistoryProblem(`the event list is not a possible history: ${p.event}: ${p.detail}`);
  const e = exposure(state, address, asOf.timestamp, meta);
  const text = JSON.stringify(e).toLowerCase();
  const ours = Object.fromEntries(Object.entries(labels).filter(([a]) => text.includes(a)));
  const note = labels[low(address)]?.note;
  if (note) e.summary.conclusion = `${note === "seeded demo" ? "Seeded demo treasury" : note[0]!.toUpperCase() + note.slice(1)}. ${e.summary.conclusion}`;
  const report = { tool: `heimdall-fhe ${VERSION}`, asOf, ...(Object.keys(ours).length ? { labels: ours } : {}), ...e };
  return { ...report, hashes: { report: canonicalHash(report) } };
}
