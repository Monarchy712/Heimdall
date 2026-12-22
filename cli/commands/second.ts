import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { pad } from "viem";
import type { Addr } from "../core/events.js";
import { compareLists, type Mismatch } from "../core/verify.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { writeAtomic } from "../lib/files.js";
import { log } from "../lib/log.js";
import { pool } from "../lib/pool.js";
import type { Hex, RawLog } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import { ACL_STREAM, downloadWindows, readWindows, slim, TOKEN_TOPICS, type SlimLog, type Stream } from "../lib/windows.js";

/**
 * The second, independent path to the event list. Three comparisons, all through a provider that did not build the tape:
 *   1. every ACL event since deployment;
 *   2. every OperatorSet event of the holder on the tokens it holds;
 *   3. the receipt of every transaction that gave someone access to one of the holder's values.
 * A token gives access in the same transaction as a transfer, so 1 and 3 together also cover every transfer of the holder.
 */
const ACL = CHAIN.acl.toLowerCase();
const TOKEN = new Set<string>(TOKEN_TOPICS);
const relevant = (l: SlimLog) => l[4] === ACL || TOKEN.has(l[5][0] ?? "");
const byPosition = (a: SlimLog, b: SlimLog) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

async function streamFrom(s: Source, stream: Stream, from: number, to: number): Promise<{ logs: SlimLog[]; calls: number }> {
  const r = await downloadWindows(s.rpc, stream, BigInt(from), BigInt(to), { dir: s.cache, window: s.window, concurrency: s.concurrency, logsOnly: true });
  return { logs: [...readWindows(s.cache, stream.name, BigInt(from), BigInt(to), s.window)], calls: r.calls };
}

export async function compareAcl(s: Source, tape: SlimLog[], from: number, to: number) {
  const { logs, calls } = await streamFrom(s, ACL_STREAM, from, to);
  return { events: logs.length, calls, mismatches: compareLists(tape.filter((l) => l[4] === ACL), logs, s.name) };
}

/** Providers limit how many addresses one log query may name; 10 is the smallest limit seen. */
export function operatorStreams(holder: Addr, tokens: Addr[]): Stream[] {
  const out: Stream[] = [];
  for (let i = 0; i < tokens.length; i += 10) {
    const address = tokens.slice(i, i + 10);
    const id = createHash("sha256").update(address.join()).digest("hex").slice(0, 8);
    out.push({ name: `operators-${holder}-${id}`, filter: { address, topics: [[TOPIC.OPERATOR_V1, TOPIC.OPERATOR_V2], pad(holder)] } });
  }
  return out;
}

export async function compareOperators(s: Source, tape: SlimLog[], holder: Addr, tokens: Addr[], from: number, to: number) {
  const mine = tape.filter((l) => (l[5][0] === TOPIC.OPERATOR_V1 || l[5][0] === TOPIC.OPERATOR_V2) && l[5][1] === pad(holder) && tokens.includes(l[4]));
  const logs: SlimLog[] = [];
  let calls = 0;
  for (const stream of operatorStreams(holder, tokens)) {
    const r = await streamFrom(s, stream, from, to);
    logs.push(...r.logs);
    calls += r.calls;
  }
  return { events: logs.length, calls, mismatches: compareLists(mine, logs.sort(byPosition), s.name) };
}

/**
 * Receipts of `hashes`, kept in the source's cache. A free provider can answer "not found" for real transactions for a
 * minute or two and then serve them again, so whatever is missing is asked for in rounds, and every round is saved.
 */
export async function receipts(s: Source, hashes: Hex[], { rounds = 25, waitMs = 8_000 } = {}): Promise<{ logs: SlimLog[]; calls: number }> {
  const p = join(s.cache, "receipts.json.gz");
  const cache: Record<Hex, SlimLog[]> = existsSync(p) ? JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) : {};
  const keep = (logs: RawLog[]) => logs.map(slim).filter(relevant);
  let calls = 0;
  let failed: unknown;
  for (let round = 0; ; round++) {
    const todo = hashes.filter((h) => !cache[h]);
    if (!todo.length) break;
    if (round >= rounds) throw failed;
    if (round) await new Promise((r) => setTimeout(r, waitMs));
    await pool(todo, 10, async (h) => {
      calls++;
      try {
        cache[h] = keep((await s.rpc.getReceipt!(h)).logs);
      } catch (e) {
        failed = e;
      }
    });
    mkdirSync(s.cache, { recursive: true });
    writeAtomic(p, gzipSync(JSON.stringify(cache)));
    log("receipts.round", { round, have: hashes.filter((h) => cache[h]).length, of: hashes.length });
  }
  return { logs: hashes.flatMap((h) => cache[h]!), calls };
}

export async function compareReceipts(s: Source, tape: SlimLog[], hashes: Hex[]) {
  const want = new Set(hashes);
  const { logs, calls } = await receipts(s, hashes);
  return { transactions: hashes.length, events: logs.length, calls, mismatches: compareLists(tape.filter((l) => want.has(l[3])), logs.sort(byPosition), `receipts from ${s.name}`) };
}

/** Whole blocks through their receipts, which do not use the node's log index. Quiet blocks must really be quiet. */
export async function compareBlocks(s: Source, tape: SlimLog[], blocks: number[]) {
  const want = new Set(blocks);
  const all = await pool(blocks, 6, (b) => s.rpc.getBlockReceipts!(BigInt(b)));
  const logs = all.flat().flatMap((r) => r.logs.map(slim)).filter(relevant).sort(byPosition);
  return { blocks: blocks.length, transactions: all.flat().length, events: logs.length, mismatches: compareLists(tape.filter((l) => want.has(l[0])), logs, `block receipts from ${s.name}`) as Mismatch[] };
}
