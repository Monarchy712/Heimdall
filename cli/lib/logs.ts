// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/logs.ts
import { errorMessage, log } from "./log.js";
import type { LogFilter, RawLog, Rpc } from "./rpc.js";

/** Shared state across fetches: the largest range size that has succeeded. */
export interface FetcherState {
  knownGood?: bigint;
  /** smallest range size that failed with a range/result-size error */
  knownBad?: bigint;
  /** sizes of successful requests, for the report */
  successes: number;
  failures: number;
  calls: number;
  rateLimits: number;
  /** largest range ever tried (provider maximum); undefined = start from the full range */
  maxRange?: bigint;
}

/** Errors that must never be retried. */
export function isFatal(msg: string): boolean {
  return /personal token/i.test(msg);
}

/**
 * The node that answered does not hold this history. Our endpoint has spells of this and then recovers, so it is
 * retried with backoff like any transient error, and never treated as "no logs" or as a range error (ADR-003).
 */
export function isMissingHistory(msg: string): boolean {
  return /pruned|missing trie node|history unavailable|header not found/i.test(msg);
}

export const newFetcherState = (): FetcherState => ({ successes: 0, failures: 0, calls: 0, rateLimits: 0 });

const RATE_LIMIT = /rate.?limit|too many requests|\b429\b|capacity|throttl/i;
const RANGE_ERR =
  /block range|range|too many|exceed|limit|response size|result window|more than|too large|query timeout|10000|max.*results/i;

export function isRateLimit(msg: string): boolean {
  return RATE_LIMIT.test(msg);
}
export function isRangeError(msg: string): boolean {
  return !RATE_LIMIT.test(msg) && !isMissingHistory(msg) && RANGE_ERR.test(msg);
}

export interface FetchOptions {
  /** stop once this many logs matching `countTopic` (or all logs when unset) have been collected */
  cap?: number;
  countTopic?: `0x${string}`;
  /** called after every successful window */
  onWindow?: (from: bigint, to: bigint, logs: RawLog[]) => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export interface FetchResult {
  logs: RawLog[];
  /** true when `cap` was reached before `toBlock` */
  truncated: boolean;
  /** last block fully covered */
  coveredTo: bigint;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Adaptive eth_getLogs over [fromBlock, toBlock]:
 * start with the full range (or the largest known-good size), halve on any range/result-size
 * error down to 1 block, back off on rate limits and transient errors, and reuse the largest
 * size that has succeeded.
 */
export async function fetchLogsAdaptive(
  rpc: Rpc,
  filter: LogFilter,
  fromBlock: bigint,
  toBlock: bigint,
  state: FetcherState,
  opts: FetchOptions = {},
): Promise<FetchResult> {
  const sleep = opts.sleep ?? defaultSleep;
  const maxRetries = opts.maxRetries ?? 6;
  const out: RawLog[] = [];
  let counted = 0;
  if (toBlock < fromBlock) return { logs: out, truncated: false, coveredTo: fromBlock - 1n };
  const full = toBlock - fromBlock + 1n;
  let window = state.knownGood !== undefined && state.knownGood < full ? state.knownGood : full;
  if (state.maxRange !== undefined && window > state.maxRange) window = state.maxRange;
  let cursor = fromBlock;
  let retries = 0;
  while (cursor <= toBlock) {
    const end = cursor + window - 1n > toBlock ? toBlock : cursor + window - 1n;
    state.calls++;
    try {
      const logs = await rpc.getLogs(filter, cursor, end);
      state.successes++;
      retries = 0;
      const size = end - cursor + 1n;
      if (state.knownBad !== undefined && size >= state.knownBad) state.knownBad = size + 1n;
      if (state.knownGood === undefined || size > state.knownGood) {
        state.knownGood = size;
        log("logs.knownGood", { size });
      }
      out.push(...logs);
      if (opts.onWindow) await opts.onWindow(cursor, end, logs);
      counted += opts.countTopic ? logs.filter((l) => l.topics[0] === opts.countTopic).length : logs.length;
      cursor = end + 1n;
      if (opts.cap !== undefined && counted >= opts.cap) return { logs: out, truncated: cursor <= toBlock, coveredTo: end };
      // reuse the largest known-good size
      window = state.knownGood;
    } catch (e) {
      state.failures++;
      const msg = errorMessage(e);
      if (isFatal(msg)) throw e;
      if (isRangeError(msg) && window > 1n) {
        const failed = end - cursor + 1n;
        if (state.knownBad === undefined || failed < state.knownBad) state.knownBad = failed;
        window = window / 2n;
        log("logs.halve", { from: cursor, window, reason: msg.slice(0, 200) });
        continue;
      }
      if (isRateLimit(msg)) state.rateLimits++;
      if (retries >= maxRetries) throw new Error(`eth_getLogs failed at ${cursor}-${end}: ${msg}`);
      // Another node of a mixed gateway may hold the history, so ask again soon; back off only for real load.
      const delay = (isMissingHistory(msg) ? 400 : Math.min(2 ** retries * 250, 30_000)) + Math.floor(Math.random() * 250);
      retries++;
      log("logs.retry", { from: cursor, to: end, retries, delay, reason: msg.slice(0, 200) });
      await sleep(delay);
    }
  }
  return { logs: out, truncated: false, coveredTo: toBlock };
}

/**
 * Narrow the gap between the largest good and smallest bad range size by binary search
 * (halving from the full range lands on sizes like 752 when the provider cap is 1,000).
 */
export async function refineWindow(rpc: Rpc, filter: LogFilter, fromBlock: bigint, toBlock: bigint, state: FetcherState): Promise<void> {
  if (state.knownGood === undefined || state.knownBad === undefined) return;
  let good = state.knownGood;
  let bad = state.knownBad;
  if (state.maxRange !== undefined && bad > state.maxRange + 1n) bad = state.maxRange + 1n;
  while (bad - good > 1n && fromBlock + bad - 1n <= toBlock) {
    const mid = good + (bad - good) / 2n;
    state.calls++;
    try {
      await rpc.getLogs(filter, fromBlock, fromBlock + mid - 1n);
      good = mid;
    } catch (e) {
      if (isFatal(errorMessage(e))) throw e;
      if (!isRangeError(errorMessage(e))) break;
      bad = mid;
    }
  }
  state.knownGood = good;
  state.knownBad = bad;
  log("logs.refined", { knownGood: good, knownBad: bad });
}
