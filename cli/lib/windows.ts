import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { TOPIC } from "./abi.js";
import { CHAIN } from "./chains.js";
import { requireHistory } from "./history.js";
import { log } from "./log.js";
import { fetchLogsAdaptive, newFetcherState } from "./logs.js";
import type { Hex, LogFilter, RawLog, Rpc } from "./rpc.js";

/** A raw log without redundant fields: [block, tx index, log index, tx hash, emitter, topics, data]. */
export type SlimLog = [block: number, tx: number, log: number, hash: Hex, emitter: Hex, topics: Hex[], data: Hex];
export const slim = (l: RawLog): SlimLog => [
  Number(l.blockNumber),
  Number(l.transactionIndex),
  Number(l.logIndex),
  l.transactionHash,
  l.address.toLowerCase() as Hex,
  l.topics,
  l.data,
];

/** What to download. `name` keeps its windows apart from other streams in the cache. */
export interface Stream {
  name: string;
  filter: LogFilter;
}

/** The two event streams Heimdall needs. Token events are taken from every contract, so no token has to be known first. */
export const TOKEN_TOPICS = [TOPIC.TRANSFER_V1, TOPIC.TRANSFER_V2, TOPIC.OPERATOR_V1, TOPIC.OPERATOR_V2, TOPIC.OBSERVER_SET];
export const ACL_STREAM: Stream = { name: "acl", filter: { address: CHAIN.acl, topics: [] } };
export const TOKEN_STREAM: Stream = { name: "token", filter: { topics: [TOKEN_TOPICS] } };

export interface ScanStats {
  stream: string;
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

/** Block windows counted from the deploy block, so a later scan reuses every full window. */
export function windowsOf(from: bigint, to: bigint, size: bigint): [bigint, bigint][] {
  const out: [bigint, bigint][] = [];
  for (let f = from; f <= to; ) {
    const end = CHAIN.aclDeployBlock + ((f - CHAIN.aclDeployBlock) / size + 1n) * size - 1n;
    const t = end > to ? to : end;
    out.push([f, t]);
    f = t + 1n;
  }
  return out;
}

const file = (dir: string, stream: string, from: bigint, to: bigint) => join(dir, `${stream}-${from}-${to}.json.gz`);

/** Read downloaded windows in block order. Throws on a gap, so a partial scan can never pass as complete. */
export function* readWindows(dir: string, stream: string, from: bigint, to: bigint, size: bigint): Generator<SlimLog> {
  for (const [f, t] of windowsOf(from, to, size)) {
    const p = file(dir, stream, f, t);
    if (!existsSync(p)) throw new Error(`scan gap: ${stream} blocks ${f}-${t} are missing`);
    yield* JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) as SlimLog[];
  }
}

export interface ScanOptions {
  dir: string;
  window: bigint;
  concurrency?: number;
  /** the source only supplies logs to compare: see HistoryOptions */
  logsOnly?: boolean;
  /**
   * false: no history guard. Only for recent blocks whose events are then compared with another provider's list, where an
   * empty answer from a node without these blocks shows up as a difference.
   */
  guard?: boolean;
  /** how often one window is asked for before the pass fails */
  retries?: number;
}

/**
 * Every event of a stream in [from, to], one resumable gzip file per window. The history guard runs before and after
 * (ADR-003), unless every window is already there.
 */
export async function downloadWindows(rpc: Rpc, stream: Stream, from: bigint, to: bigint, o: ScanOptions): Promise<ScanStats> {
  const t0 = Date.now();
  mkdirSync(o.dir, { recursive: true });
  const windows = windowsOf(from, to, o.window);
  const missing = o.guard !== false && windows.some(([f, t]) => !existsSync(file(o.dir, stream.name, f, t)));
  if (missing) await requireHistory(rpc, CHAIN.acl, CHAIN.aclDeployBlock, { logsOnly: o.logsOnly });
  const st = newFetcherState();
  st.maxRange = o.window;
  let next = 0;
  let cached = 0;
  let logs = 0;
  let done = 0;
  const worker = async () => {
    for (let w = windows[next++]; w; w = windows[next++]) {
      const [f, t] = w;
      const p = file(o.dir, stream.name, f, t);
      if (existsSync(p)) cached++;
      else {
        const r = await fetchLogsAdaptive(rpc, stream.filter, f, t, st, { maxRetries: o.retries ?? 8 });
        const tmp = `${p}.${process.pid}.tmp`; // two runs at once must not share a half-written file
        writeFileSync(tmp, gzipSync(JSON.stringify(r.logs.map(slim))));
        renameSync(tmp, p); // a killed run never leaves a half-written window
        logs += r.logs.length;
      }
      if (++done % 100 === 0) log("scan.progress", { stream: stream.name, done, of: windows.length, logs });
    }
  };
  await Promise.all(Array.from({ length: o.concurrency ?? 6 }, worker));
  if (missing) await requireHistory(rpc, CHAIN.acl, CHAIN.aclDeployBlock, { logsOnly: o.logsOnly });
  return { stream: stream.name, fromBlock: from, toBlock: to, windows: windows.length, cachedWindows: cached, calls: st.calls, failures: st.failures, rateLimits: st.rateLimits, logs, seconds: Math.round((Date.now() - t0) / 1000) };
}
