import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { low } from "../core/events.js";
import type { Checked } from "../core/site.js";
import { builders, hashLogs, type Tape } from "../core/tape.js";
import { compareLists } from "../core/verify.js";
import { CHAIN } from "../lib/chains.js";
import { log } from "../lib/log.js";
import { patient } from "../lib/patient.js";
import { pool } from "../lib/pool.js";
import { PUBLIC_RPCS } from "../lib/public-rpcs.js";
import { makeRpc, type Hex, type Rpc } from "../lib/rpc.js";
import { sameProvider, type Source } from "../lib/sources.js";
import type { SlimLog } from "../lib/windows.js";
import { aclEvents, streamFrom, tokenStreams } from "./second.js";

/**
 * The history in the repository, compared as a whole with providers that did not build it (P6-A2). Without this record
 * the page and `disclosure check` would have to call every older payment "reported by one provider only".
 */
export const CONFIRMED_FILE = "data/confirmed.json";
interface Record extends Checked {
  /** the fingerprint of all events up to `to` */
  sha256: string;
}
/** The record, if it belongs to this history. */
export function confirmedIn(tape: Tape, path = CONFIRMED_FILE): Checked[] {
  if (!existsSync(path)) return [];
  const { sha256, ...r } = JSON.parse(readFileSync(path, "utf8")) as Record;
  const end = tape.logs.findIndex((l) => l[0] > r.to);
  const upTo = end < 0 ? tape.logs : tape.logs.slice(0, end);
  return r.from <= tape.manifest.fromBlock && r.to <= tape.manifest.pinned.block && r.events === upTo.length && hashLogs(upTo) === sha256 ? [r] : [];
}

const NAMES = 10;
/** Blocks before a contract's first known event from which on it is asked about. */
const EARLIER = 20_000;
/**
 * From which block on each contract has to be asked about. A contract without code cannot have an event, so a block
 * without code, just before its first known event, is where the question can begin. Whoever built the list is not asked.
 */
async function startsOf(first: Map<Hex, number>, from: number, view: Rpc): Promise<Map<Hex, number>> {
  const out = new Map<Hex, number>();
  await pool([...first], 8, async ([a, block]) => {
    for (let back = EARLIER; ; back *= 4) {
      const at = block - back;
      if (at <= from) return void out.set(a, from);
      if ((await patient(() => view.getCode(a, BigInt(at)), { waitMs: 1_000 })) === "0x") return void out.set(a, at + 1);
    }
  });
  return out;
}

export async function confirmTape(tape: Tape, all: Source[], path = CONFIRMED_FILE): Promise<{ record: Record | null; different: string[] }> {
  const { fromBlock: from, pinned } = tape.manifest;
  const second = all.find((s) => !builders(tape.manifest).some((b) => sameProvider(b, s.name)));
  if (!second) throw new Error("no configured provider besides the one that built the history");
  if (low((await second.rpc.getBlockHeader(BigInt(pinned.block))).hash) !== low(pinned.hash)) throw new Error(`${second.name} has another last block`);
  const isAcl = (l: SlimLog) => l[4] === low(CHAIN.acl);
  const mine = tape.logs.filter((l) => !isAcl(l));
  const first = new Map<Hex, number>();
  for (const l of mine) if (!first.has(l[4])) first.set(l[4], l[0]);
  const starts = [...(await startsOf(first, from, makeRpc(PUBLIC_RPCS.sentio)))].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  const theirs: SlimLog[] = [];
  // Neighbours by age share a question, so nobody asks about years in which a contract did not exist.
  for (let i = 0; i < starts.length; i += NAMES) {
    const group = starts.slice(i, i + NAMES);
    for (const stream of tokenStreams(group.map((g) => g[0]))) theirs.push(...(await streamFrom(second, stream, group[0]![1], pinned.block)).logs);
    log("confirm.progress", { tokens: Math.min(i + NAMES, starts.length), of: starts.length, events: theirs.length });
  }
  const acl = await aclEvents(second, from, pinned.block);
  const order = theirs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const wrong = [...compareLists(tape.logs.filter(isAcl), acl.logs, second.name), ...compareLists(mine, order, second.name)];
  if (wrong.length) return { record: null, different: wrong.map((m) => `${m.event}: ${m.rebuilt}, ${m.chain}`) };
  const record: Record = { from, to: pinned.block, events: tape.logs.length, acl: second.name, tokens: second.name, sha256: tape.manifest.sha256 };
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  return { record, different: [] };
}
