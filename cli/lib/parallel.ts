// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/parallel.ts
import { errorMessage, log } from "./log.js";
import { fetchLogsAdaptive, isFatal, refineWindow, type FetcherState } from "./logs.js";
import type { Hex, LogFilter, RawLog, Rpc } from "./rpc.js";

export interface WindowCache {
  get(from: bigint, to: bigint): RawLog[] | undefined;
  put(from: bigint, to: bigint, logs: RawLog[]): void;
}

export interface ParallelOptions {
  concurrency?: number; // initial, default 4
  cap?: number;
  countTopic?: Hex;
  cache?: WindowCache;
  /** abort when no window has completed for this long (stop condition: 15 min) */
  stallMs?: number;
  label?: string;
  sleep?: (ms: number) => Promise<void>;
  /** max window size; default: the fetcher's largest known-good size */
  windowSize?: bigint;
  /** align window starts to multiples of the window size, so reruns with a later toBlock reuse cached windows */
  align?: boolean;
  /** "desc" processes the newest windows first (capped counts finish sooner on active pools). Default "asc". */
  order?: "asc" | "desc";
}

export interface ParallelResult {
  logs: RawLog[];
  truncated: boolean;
  coveredTo: bigint;
  /** lowest block of the completed range (== fromBlock unless a desc fetch stopped at the cap) */
  coveredFrom: bigint;
  /** completed windows in ascending order — the range ledger */
  ledger: { from: bigint; to: bigint; logs: number; cached: boolean }[];
  concurrency: { initial: number; min: number; final: number };
  rateLimits: number;
  calls: number;
}

export class StallError extends Error {}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Concurrent eth_getLogs over [fromBlock, toBlock] in windows of the largest known-good size.
 * The first window is fetched adaptively from the full range to learn that size.
 * On rate limits, concurrency halves (4 → 2 → 1). Results are returned in block order.
 */
export async function fetchLogsParallel(
  rpc: Rpc,
  filter: LogFilter,
  fromBlock: bigint,
  toBlock: bigint,
  state: FetcherState,
  opts: ParallelOptions = {},
): Promise<ParallelResult> {
  const sleep = opts.sleep ?? defaultSleep;
  const stallMs = opts.stallMs ?? 15 * 60_000;
  const label = opts.label ?? "logs";
  const callsBefore = state.calls;
  const rlBefore = state.rateLimits;
  const initial = opts.concurrency ?? 4;
  let allowed = initial;
  let minUsed = initial;
  const empty: ParallelResult = {
    logs: [],
    truncated: false,
    coveredTo: fromBlock - 1n,
    coveredFrom: fromBlock,
    ledger: [],
    concurrency: { initial, min: initial, final: initial },
    rateLimits: 0,
    calls: 0,
  };
  if (toBlock < fromBlock) return empty;

  // Learn the window size if unknown: one adaptive fetch starting at the full range.
  if (state.knownGood === undefined && opts.windowSize === undefined) {
    // cap 0 stops after the first successful window; it only teaches knownGood
    await fetchLogsAdaptive(rpc, filter, fromBlock, toBlock, state, { cap: 0, sleep });
    await refineWindow(rpc, filter, fromBlock, toBlock, state);
  }
  const size = opts.windowSize ?? state.knownGood ?? 1_000n;
  const windows: { from: bigint; to: bigint }[] = [];
  for (let f = fromBlock; f <= toBlock; ) {
    let end = f + size - 1n;
    if (opts.align) end = (f / size) * size + size - 1n; // grid-aligned boundary
    if (end > toBlock) end = toBlock;
    windows.push({ from: f, to: end });
    f = end + 1n;
  }
  if (opts.order === "desc") windows.reverse();

  if (windows.length > 500) {
    const msg = `[${label}] estimated ${windows.length} eth_getLogs calls over blocks ${fromBlock}-${toBlock} (${toBlock - fromBlock + 1n} blocks, window ${size}), concurrency ${initial}`;
    process.stderr.write(msg + "\n");
    log("download.estimate", { label, calls: windows.length, fromBlock, toBlock, window: size, concurrency: initial });
  }

  const results: (RawLog[] | undefined)[] = new Array(windows.length);
  const cachedFlags: boolean[] = new Array(windows.length).fill(false);
  let next = 0;
  let stop = false;
  let prefix = 0; // windows [0, prefix) complete
  let prefixCount = 0;
  let lastProgress = Date.now();
  let rlSeen = state.rateLimits;
  let stallErr: Error | undefined;
  let done = 0;

  const advancePrefix = () => {
    while (prefix < windows.length && results[prefix] !== undefined) {
      const ls = results[prefix] as RawLog[];
      prefixCount += opts.countTopic ? ls.filter((l) => l.topics[0] === opts.countTopic).length : ls.length;
      prefix++;
      if (opts.cap !== undefined && prefixCount >= opts.cap) {
        stop = true;
        return;
      }
    }
  };

  const worker = async (id: number) => {
    while (!stop) {
      if (id >= allowed) return;
      const idx = next++;
      if (idx >= windows.length) return;
      const w = windows[idx] as { from: bigint; to: bigint };
      const cached = opts.cache?.get(w.from, w.to);
      if (cached) {
        results[idx] = cached;
        cachedFlags[idx] = true;
      } else {
        for (;;) {
          try {
            const r = await fetchLogsAdaptive(rpc, filter, w.from, w.to, state, { sleep, maxRetries: 6 });
            results[idx] = r.logs;
            opts.cache?.put(w.from, w.to, r.logs);
            break;
          } catch (e) {
            if (isFatal(errorMessage(e))) {
              stallErr = e as Error;
              stop = true;
              return;
            }
            if (Date.now() - lastProgress > stallMs) {
              stallErr = new StallError(`no progress for ${Math.round(stallMs / 60000)} min: ${errorMessage(e)}`);
              stop = true;
              return;
            }
            log("window.retry", { label, from: w.from, to: w.to, reason: errorMessage(e).slice(0, 160) });
            await sleep(5_000);
          }
        }
      }
      lastProgress = Date.now();
      done++;
      if (state.rateLimits - rlSeen >= 2 && allowed > 1) {
        allowed = Math.max(1, Math.floor(allowed / 2));
        minUsed = Math.min(minUsed, allowed);
        rlSeen = state.rateLimits;
        log("concurrency.drop", { label, concurrency: allowed });
      }
      advancePrefix();
      if (done % 500 === 0) log("download.progress", { label, done, of: windows.length, calls: state.calls - callsBefore, concurrency: allowed });
    }
  };

  await Promise.all(Array.from({ length: initial }, (_, i) => worker(i)));
  if (stallErr) throw stallErr;
  advancePrefix();

  const done_: { w: { from: bigint; to: bigint }; ls: RawLog[]; cached: boolean }[] = [];
  for (let i = 0; i < prefix; i++) done_.push({ w: windows[i] as { from: bigint; to: bigint }, ls: results[i] as RawLog[], cached: cachedFlags[i] ?? false });
  done_.sort((a, b) => (a.w.from < b.w.from ? -1 : 1));
  const logs: RawLog[] = [];
  const ledger: ParallelResult["ledger"] = [];
  for (const d of done_) {
    logs.push(...d.ls);
    ledger.push({ from: d.w.from, to: d.w.to, logs: d.ls.length, cached: d.cached });
  }
  const coveredTo = ledger.length ? (ledger[ledger.length - 1] as { to: bigint }).to : fromBlock - 1n;
  const coveredFrom = ledger.length ? (ledger[0] as { from: bigint }).from : toBlock + 1n;
  return {
    logs,
    truncated: prefix < windows.length,
    coveredTo,
    coveredFrom,
    ledger,
    concurrency: { initial, min: minUsed, final: allowed },
    rateLimits: state.rateLimits - rlBefore,
    calls: state.calls - callsBefore,
  };
}
