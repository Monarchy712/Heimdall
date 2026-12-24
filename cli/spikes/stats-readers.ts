/**
 * Who stands behind the 240 wallets of docs/submission (15.3%, "excluding likely payers")? Counts, for each account that
 * needs a review, in how many of these wallets it can read a transfer or a balance. Offline, from the repository's history:
 * npx tsx cli/spikes/stats-readers.ts > reports/stats-readers.json
 * Written by an auditor who had not seen `cli/commands/stats.ts` (P7-F).
 */
import { toEvent } from "../core/events.js";
import { exposure, type Count } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { readTape } from "../core/tape.js";
import { readLabels } from "../lib/labels.js";

const tape = readTape();
const labels = readLabels();
const state = reduce(tape.logs.map(toEvent), tape.manifest.pinned.block);
const contracts = new Set<string>(tape.meta.contracts);
const some = (c: Count) => c.amounts + c.balances > 0;
const wallets = { all: 0, withReader: 0, withoutLikelyPayers: 0 };
const readers = new Map<string, number>();
for (const a of state.handlesOf.keys()) {
  if (!state.transfers.has(a)) continue;
  const e = exposure(state, a, tape.manifest.pinned.timestamp, tape.meta);
  if (!e.tokens.length || labels[a] || contracts.has(a)) continue;
  wallets.all++;
  const payer = new Map<string, boolean>();
  const add = (x: string, only: boolean) => payer.set(x, only && (payer.get(x) ?? true));
  for (const r of e.permanentAccess) if (r.level === "REVIEW" && some(r.review)) add(r.account, r.reasons.filter((q) => some(q.count)).every((q) => q.code === "probable-payer"));
  for (const d of [...e.delegates, ...e.delegatesOfOthers, ...e.tokenLevelReaders.flatMap((t) => t.readers)]) if (some(d.count)) add(d.account, false);
  if (payer.size) wallets.withReader++;
  const rest = [...payer].filter(([, only]) => !only);
  if (rest.length) wallets.withoutLikelyPayers++;
  for (const [x] of rest) readers.set(x, (readers.get(x) ?? 0) + 1);
}
const most = [...readers].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 10);
console.log(JSON.stringify({ block: tape.manifest.pinned.block, wallets, differentReaders: readers.size, behindMostWallets: most.map(([account, n]) => ({ account, wallets: n })) }, null, 2));
