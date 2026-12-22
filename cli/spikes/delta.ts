/**
 * P4-D6: the web app's plan is a holder's file from a snapshot, plus the events since. Is that as good as a full scan? Cuts
 * the saved history at an earlier block, does what the app would do, and compares.   npx tsx cli/spikes/delta.ts <blocks>
 */
import { isDeepStrictEqual } from "node:util";
import { basis } from "../commands/scan.js";
import { toEvent } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { holderFile } from "../core/slice.js";
import { readTape } from "../core/tape.js";

const tape = readTape();
const { block: end, timestamp } = tape.manifest.pinned;
const cut = end - Number(process.argv[2]);
const events = tape.logs.map(toEvent);
const n = events.findIndex((e) => e.block > cut);
const [oldLogs, oldEvents, fresh] = [tape.logs.slice(0, n), events.slice(0, n), events.slice(n)];
const [before, full] = [reduce(oldEvents, cut), reduce(events, end)];
const contracts = new Set(tape.meta.contracts);
const touched = new Set<string>();
for (const e of fresh) for (const a of e.kind === "allow" ? [e.account, e.caller] : e.kind === "transfer" ? [e.from, e.to] : e.kind === "operator" ? [e.holder] : e.kind === "delegate" || e.kind === "revoke" ? [e.delegator] : []) if (!contracts.has(a) && !/^0x0{40}$/.test(a)) touched.add(a);
const wallets = [...touched].sort().filter((_, i, all) => i % Math.ceil(all.length / 300) === 0);
let [same, reasons, counts] = [0, 0, 0];
const examples: string[] = [];
for (const a of wallets) {
  const f = holderFile(before, oldLogs, oldEvents, a, basis(tape), tape.meta, {});
  // New ACL events, unfiltered, and the holder's own token events: what a page can ask a public RPC for.
  const mine = fresh.filter((e) => (e.kind === "transfer" ? e.from === a || e.to === a : e.kind === "operator" ? e.holder === a : e.kind === "observer" ? e.account === a : true));
  const page = exposure(reduce([...f.logs.map(toEvent), ...mine], end), a, timestamp, tape.meta);
  const cli = exposure(full, a, timestamp, tape.meta);
  if (isDeepStrictEqual(page, cli)) same++;
  else if (page.summary.needReview === cli.summary.needReview) reasons++;
  else (counts++, examples.push(`${a}: ${page.summary.needReview} instead of ${cli.summary.needReview}`));
}
console.log(JSON.stringify({ blocks: end - cut, newEvents: fresh.length, walletsTouched: touched.size, compared: wallets.length, identical: same, sameCountOtherText: reasons, otherCount: counts, examples: examples.slice(0, 5) }));
