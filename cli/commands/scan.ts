import { isAddress } from "viem";
import { toEvent, type Ev } from "../core/events.js";
import { exposure, type Exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { readTape, TapeError, type Tape } from "../core/tape.js";
import { canonicalHash } from "../lib/canonical.js";
import { UsageError } from "../lib/env.js";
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
export function scan(address: string, tape: Tape = readTape(), events: Ev[] = tape.logs.map(toEvent)): ScanReport {
  requireAddress(address);
  const state = reduce(events, tape.manifest.pinned.block);
  const p = state.problems[0];
  if (p) throw new TapeError(`the event list is not a possible history: ${p.event}: ${p.detail}`);
  const report = { tool: `heimdall-fhe ${VERSION}`, asOf: basis(tape), ...exposure(state, address, tape.manifest.pinned.timestamp, tape.meta) };
  return { ...report, hashes: { report: canonicalHash(report) } };
}
