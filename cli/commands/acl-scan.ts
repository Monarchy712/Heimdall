import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { CHAIN } from "../lib/chains.js";
import { requireHistory } from "../lib/history.js";
import { log } from "../lib/log.js";
import { fetchLogsAdaptive, newFetcherState } from "../lib/logs.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";

/** A log without the fields the reducer never uses: [block, tx index, log index, tx hash, topics, data]. */
export type SlimLog = [number, number, number, Hex, Hex[], Hex];
const slim = (l: RawLog): SlimLog => [Number(l.blockNumber), Number(l.transactionIndex), Number(l.logIndex), l.transactionHash, l.topics, l.data];

export const ACL_CACHE = ".cache/acl-97";
export const WINDOW = 10_000n;

export interface ScanStats {
  fromBlock: bigint;
  toBlock: bigint;
  windows: number;
  cachedWindows: number;
  calls: number;
  failures: number;
  rateLimits: number;
  logs: number;
  seconds: number;
}

const file = (dir: string, from: bigint, to: bigint) => join(dir, `${from}-${to}.json.gz`);

/** Read cached windows in block order. Throws if the ledger has a gap, so a partial scan can never pass as complete. */
export function* readScan(dir: string, fromBlock: bigint, toBlock: bigint): Generator<SlimLog> {
  for (let f = fromBlock; f <= toBlock; f += WINDOW) {
    const to = f + WINDOW - 1n > toBlock ? toBlock : f + WINDOW - 1n;
    const p = file(dir, f, to);
    if (!existsSync(p)) throw new Error(`scan gap: blocks ${f}-${to} are missing`);
    yield* JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) as SlimLog[];
  }
}

/** Every ACL event from the deploy block to `toBlock`, one resumable gzip file per 10,000-block window. */
export async function scanAcl(rpc: Rpc, toBlock: bigint, dir = ACL_CACHE, concurrency = 6): Promise<ScanStats> {
  const t0 = Date.now();
  await requireHistory(rpc, CHAIN.acl, CHAIN.aclDeployBlock);
  mkdirSync(dir, { recursive: true });
  const windows: [bigint, bigint][] = [];
  for (let f: bigint = CHAIN.aclDeployBlock; f <= toBlock; f += WINDOW) windows.push([f, f + WINDOW - 1n > toBlock ? toBlock : f + WINDOW - 1n]);
  const st = newFetcherState();
  st.maxRange = WINDOW;
  let next = 0;
  let cached = 0;
  let logs = 0;
  const worker = async () => {
    for (let w = windows[next++]; w; w = windows[next++]) {
      const [from, to] = w;
      const p = file(dir, from, to);
      if (existsSync(p)) {
        cached++;
        continue;
      }
      const r = await fetchLogsAdaptive(rpc, { address: CHAIN.acl, topics: [] }, from, to, st, { maxRetries: 8 });
      writeFileSync(p + ".tmp", gzipSync(JSON.stringify(r.logs.map(slim))));
      renameSync(p + ".tmp", p); // a killed run never leaves a half-written window
      logs += r.logs.length;
      if (next % 200 === 0) log("scan.progress", { window: next, of: windows.length, logs });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  await requireHistory(rpc, CHAIN.acl, CHAIN.aclDeployBlock);
  return { fromBlock: CHAIN.aclDeployBlock, toBlock, windows: windows.length, cachedWindows: cached, calls: st.calls, failures: st.failures, rateLimits: st.rateLimits, logs, seconds: Math.round((Date.now() - t0) / 1000) };
}
