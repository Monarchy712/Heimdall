/**
 * P4-D5 and D6: cut every wallet's file from the saved history, check that it gives the same exposure map as the whole
 * history, and measure the sizes.   npx tsx cli/spikes/slices.ts <part> <parts>
 */
import { isDeepStrictEqual } from "node:util";
import { gzipSync } from "node:zlib";
import { basis } from "../commands/scan.js";
import { toEvent } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { holderFile } from "../core/slice.js";
import { readTape } from "../core/tape.js";
import { readLabels } from "../lib/labels.js";

const [part, parts] = [Number(process.argv[2]), Number(process.argv[3])];
const tape = readTape();
const events = tape.logs.map(toEvent);
const state = reduce(events, tape.manifest.pinned.block);
const contracts = new Set(tape.meta.contracts);
const wallets = [...new Set([...state.handlesOf.keys(), ...state.transfers.keys()])].filter((a) => !contracts.has(a) && !/^0x0{40}$/.test(a)).sort();
const delegations = tape.logs.filter((_, i) => events[i]!.kind === "delegate" || events[i]!.kind === "revoke");
const shared = new Set(delegations.map((l) => `${l[0]}:${l[2]}`));
const time = tape.manifest.pinned.timestamp;
const sizes: number[] = [];
let different = 0;
for (const [i, a] of wallets.entries()) {
  if (i % parts !== part) continue;
  const f = holderFile(state, tape.logs, events, a, basis(tape), tape.meta, readLabels());
  // The delegations are the same for everyone, so the app loads them once, from one shared file.
  const own = { ...f, logs: f.logs.filter((l) => !shared.has(`${l[0]}:${l[2]}`)) };
  sizes.push(gzipSync(JSON.stringify(own)).length);
  if (!isDeepStrictEqual(exposure(reduce(f.logs.map(toEvent), f.asOf.block), a, time, f.meta), exposure(state, a, time, tape.meta))) different++;
}
console.log(JSON.stringify({ part, wallets: sizes.length, all: wallets.length, different, sizes, delegationsGz: gzipSync(JSON.stringify(delegations)).length, delegations: delegations.length }));
