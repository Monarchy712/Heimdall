/**
 * P4-D6: the web app's plan is a holder's file from a snapshot, plus the events since. Is that as good as a full scan? Cuts
 * the saved history at an earlier block, does what the app would do, and compares. P5-A2: whether a value that is new to
 * the holder is new at all comes from real receipts of a public provider.   npx tsx cli/spikes/delta.ts <blocks> [part] [parts]
 */
import { isDeepStrictEqual } from "node:util";
import { basis } from "../commands/scan.js";
import { toEvent } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { lateValues, madeIn, mayBeOlder } from "../core/fresh.js";
import { publicSources } from "../lib/sources.js";
import { pool } from "../lib/pool.js";
import type { Hex } from "../lib/rpc.js";
import { reduce } from "../core/reducer.js";
import { holderFile, indexHistory, mergeLogs, delegationsOf } from "../core/slice.js";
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
const [part, parts] = [Number(process.argv[3] ?? 0), Number(process.argv[4] ?? 1)];
const wallets = [...touched].sort().filter((a, i, all) => i % Math.ceil(all.length / 300) === 0 || fresh.some((e) => e.kind === "allow" && e.account === a && before.grants.has(e.handle) && !before.grants.get(e.handle)!.has(a))).filter((_, i) => i % parts === part);
const c = { identical: 0, sameCountOtherText: 0, otherCount: 0, saysOlder: 0, reallyOlder: 0, hiddenBefore: 0, stillHidden: 0, lateValues: 0, notProven: 0, receipts: 0, noReceipt: 0 };
const examples: string[] = [];
const index = indexHistory(before, oldLogs, oldEvents, tape.meta);
const cache = new Map<Hex, Set<Hex>>();
const rpc = publicSources()[0]!.rpc;
for (const a of wallets) {
  const f = holderFile(index, a, basis(tape), {});
  // New ACL events, unfiltered, and the holder's own token events: what a page can ask a public RPC for.
  const mine = fresh.filter((e) => (e.kind === "transfer" ? e.from === a || e.to === a : e.kind === "operator" ? e.holder === a : e.kind === "observer" ? e.account === a : true));
  const saved = mergeLogs(f.logs, delegationsOf(index)).map(toEvent);
  const late = lateValues(reduce(saved, cut), mine, a);
  await pool([...new Set(late.flatMap((l) => l.tx ?? []))].filter((t) => !cache.has(t)), 8, async (t) => {
    c.receipts++;
    try {
      cache.set(t, madeIn((await rpc.getReceipt!(t)).logs));
    } catch {
      c.noReceipt++;
    }
  });
  const unsure = mayBeOlder(late, cache);
  const events2 = [...saved, ...mine];
  const page = exposure(reduce(events2, end), a, timestamp, tape.meta, unsure);
  const without = exposure(reduce(events2, end), a, timestamp, tape.meta);
  const cli = exposure(full, a, timestamp, tape.meta);
  const older = late.filter((l) => before.grants.has(l.handle));
  c.lateValues += late.length;
  c.notProven += unsure.size;
  if (unsure.size) c.saysOlder++;
  if (older.length) c.reallyOlder++;
  // The error of GATE 4: an older value whose earlier readers the page does not know, and no word about it.
  if (older.length && !isDeepStrictEqual(without, cli)) c.hiddenBefore++;
  if (older.some((l) => !unsure.has(l.handle))) c.stillHidden++;
  if (isDeepStrictEqual(page, cli)) c.identical++;
  else if (page.summary.needReview === cli.summary.needReview) c.sameCountOtherText++;
  else (c.otherCount++, examples.push(`${a}: ${page.summary.needReview} instead of ${cli.summary.needReview}, may be older: ${unsure.size}`));
}
console.log(JSON.stringify({ blocks: end - cut, compared: wallets.length, ...c, examples: examples.slice(0, 5) }));
