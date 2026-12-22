import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Addr } from "../core/events.js";
import { CHAIN } from "../lib/chains.js";
import { writeAtomic } from "../lib/files.js";
import { HistoryError } from "../lib/history.js";
import { errorMessage, log } from "../lib/log.js";
import { isMissingHistory } from "../lib/logs.js";
import { pool } from "../lib/pool.js";
import type { Hex, RawLog } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import { ACL_STREAM, downloadWindows, readWindows, slim, TOKEN_TOPICS, type SlimLog, type Stream } from "../lib/windows.js";

/**
 * The second, independent path to the event list, through providers that did not build the tape:
 *   1. every ACL event since deployment;
 *   2. every event of the tokens the holder holds: transfers, operators and observers;
 *   3. the receipt of every transaction that gave someone access to one of the holder's values;
 *   4. a sample of whole blocks.
 * This file only fetches. The comparison is `compareLists` in core/verify.ts.
 */
const ACL = CHAIN.acl.toLowerCase();
const TOKEN = new Set<string>(TOKEN_TOPICS);
const relevant = (l: SlimLog) => l[4] === ACL || TOKEN.has(l[5][0] ?? "");
const byPosition = (a: SlimLog, b: SlimLog) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * All windows of a stream. The free provider sometimes answers "pruned history" for a minute or two and then serves the
 * same range again, so a failed pass is repeated. Windows that arrived are kept, so no pass starts over.
 */
export async function streamFrom(s: Source, stream: Stream, from: number, to: number, { rounds = 15, waitMs = 10_000, retries = 8 } = {}): Promise<{ logs: SlimLog[]; calls: number }> {
  for (let round = 1; ; round++) {
    try {
      const r = await downloadWindows(s.rpc, stream, BigInt(from), BigInt(to), { dir: s.cache, window: s.window, concurrency: s.concurrency, logsOnly: true, retries });
      return { logs: [...readWindows(s.cache, stream.name, BigInt(from), BigInt(to), s.window)], calls: r.calls };
    } catch (e) {
      if (round >= rounds || !(e instanceof HistoryError || isMissingHistory(errorMessage(e)))) throw e;
      log("logs.round", { stream: stream.name, round });
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

export const aclEvents = (s: Source, from: number, to: number) => streamFrom(s, ACL_STREAM, from, to);

/** Providers limit how many addresses one log query may name; 10 is the smallest limit seen. */
export function tokenStreams(tokens: Addr[]): Stream[] {
  const out: Stream[] = [];
  for (let i = 0; i < tokens.length; i += 10) {
    const address = tokens.slice(i, i + 10);
    out.push({ name: `tokens-${createHash("sha256").update(address.join()).digest("hex").slice(0, 12)}`, filter: { address, topics: [TOKEN_TOPICS] } });
  }
  return out;
}

/** Every transfer, operator and observer event of these tokens, whoever it concerns. */
export async function tokenEvents(s: Source, tokens: Addr[], from: number, to: number): Promise<{ logs: SlimLog[]; calls: number }> {
  const logs: SlimLog[] = [];
  let calls = 0;
  for (const stream of tokenStreams(tokens)) {
    const r = await streamFrom(s, stream, from, to);
    logs.push(...r.logs);
    calls += r.calls;
  }
  return { logs: logs.sort(byPosition), calls };
}

/**
 * Receipts of `hashes`, kept in the source's cache. A free provider can answer "not found" for real transactions for a
 * minute or two and then serve them again, so whatever is missing is asked for in rounds, and every round is saved.
 */
export async function receipts(s: Pick<Source, "rpc" | "cache">, hashes: Hex[], { rounds = 25, waitMs = 8_000 } = {}): Promise<{ logs: SlimLog[]; calls: number }> {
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

/** Whole blocks through their receipts, which do not use the node's log index. Quiet blocks must really be quiet. */
export async function wholeBlocks(s: Pick<Source, "rpc">, blocks: number[], { tries = 6, waitMs = 1_500 } = {}): Promise<SlimLog[]> {
  const all = await pool(blocks, 5, async (b) => {
    for (let i = 1; ; i++) {
      try {
        return await s.rpc.getBlockReceipts!(BigInt(b));
      } catch (e) {
        if (i >= tries) throw e;
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  });
  return all.flat().flatMap((r) => r.logs.map(slim)).filter(relevant).sort(byPosition);
}
