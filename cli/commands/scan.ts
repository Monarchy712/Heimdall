import { parseAddress } from "../core/load.js";
import { toEvent, type Ev } from "../core/events.js";
import { HistoryProblem, scanReport, type Basis, type ScanReport } from "../core/report.js";
import { readTape, TapeError, type Tape } from "../core/tape.js";
import { UsageError } from "../lib/env.js";
import { messageOf } from "../lib/errors.js";
import { readLabels, type Labels } from "../lib/labels.js";

export type { Basis, ScanReport } from "../core/report.js";

export const basis = (t: Tape): Basis => ({
  chainId: t.manifest.chainId,
  block: t.manifest.pinned.block,
  blockHash: t.manifest.pinned.hash,
  timestamp: t.manifest.pinned.timestamp,
  tapeSha256: t.manifest.sha256,
  metaSha256: t.manifest.meta.sha256,
  events: t.manifest.events,
});

/** Also finds a typing mistake: capital letters in an address are a checksum. Without this, a wrong address looks like one without a history. */
export function requireAddress(a: string): void {
  try {
    parseAddress(a);
  } catch (e) {
    throw new UsageError(`${JSON.stringify(a)}: ${messageOf(e)}`);
  }
}

/** The exposure map from the tape alone: no RPC, so a fresh clone gets the same report and the same hash. */
export function scan(address: string, tape: Tape = readTape(), events: Ev[] = tape.logs.map(toEvent), labels: Labels = readLabels()): ScanReport {
  requireAddress(address);
  try {
    return scanReport(address, events, tape.meta, basis(tape), labels);
  } catch (e) {
    throw e instanceof HistoryProblem ? new TapeError(e.message) : e;
  }
}
