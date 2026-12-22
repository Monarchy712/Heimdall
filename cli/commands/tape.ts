import { toEvent } from "../core/events.js";
import { appendSegment, readManifest, readTape, TAPE_DIR, TapeError, type Meta, type Tape } from "../core/tape.js";
import { CHAIN } from "../lib/chains.js";
import { log } from "../lib/log.js";
import { addressesIn, readMeta } from "../lib/meta.js";
import type { Hex } from "../lib/rpc.js";
import { checkSources, healthy, type Source } from "../lib/sources.js";
import { ACL_STREAM, downloadWindows, readWindows, TOKEN_STREAM, type SlimLog } from "../lib/windows.js";

/** Both streams from one source, merged into chain order. Each window is downloaded once and kept in the source's cache. */
export async function downloadEvents(s: Source, from: number, to: number): Promise<{ logs: SlimLog[]; calls: number; cachedWindows: number; windows: number }> {
  const o = { dir: s.cache, window: s.window, concurrency: s.concurrency };
  const stats = await Promise.all([ACL_STREAM, TOKEN_STREAM].map((stream) => downloadWindows(s.rpc, stream, BigInt(from), BigInt(to), o)));
  return { logs: readEvents(s, from, to), calls: stats.reduce((n, x) => n + x.calls, 0), cachedWindows: stats.reduce((n, x) => n + x.cachedWindows, 0), windows: stats.reduce((n, x) => n + x.windows, 0) };
}

export function readEvents(s: Pick<Source, "cache" | "window">, from: number, to: number): SlimLog[] {
  const logs = [ACL_STREAM, TOKEN_STREAM].flatMap((stream) => [...readWindows(s.cache, stream.name, BigInt(from), BigInt(to), s.window)]);
  return logs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

export interface UpdateResult {
  tape: Tape;
  added: number;
  calls: number;
  builtFrom: string;
}

/** Build the tape, or extend it from its pinned block to `to` (default: the finalized head). */
export async function updateTape(all: Source[], to?: number, dir = TAPE_DIR): Promise<UpdateResult> {
  const old = readManifest(dir) ? readTape(dir) : null;
  const source = healthy(await checkSources(all), true);
  if ((await source.rpc.chainId()) !== CHAIN.id) throw new Error(`${source.name} is not chain ${CHAIN.id}`);
  const head = Number(await source.rpc.blockNumber("finalized"));
  const target = to ?? head;
  if (target > head) throw new TapeError(`block ${target} is not finalized yet (finalized head: ${head})`);
  if (old) {
    const p = old.manifest.pinned;
    const h = await source.rpc.getBlockHeader(BigInt(p.block));
    if (h.hash !== p.hash) throw new TapeError(`the chain's block ${p.block} is not the one the tape is pinned to`);
    if (target <= p.block) return { tape: old, added: 0, calls: 0, builtFrom: source.name };
  }
  const from = old ? old.manifest.pinned.block + 1 : Number(CHAIN.aclDeployBlock);
  const { logs, calls } = await downloadEvents(source, from, target);
  log("tape.downloaded", { from, to: target, events: logs.length, calls });
  const h = await source.rpc.getBlockHeader(BigInt(target));
  const meta = await readMeta(source.rpc, old ? [...old.logs, ...logs] : logs, BigInt(target));
  const tape = appendSegment(old, logs, { block: target, hash: h.hash, timestamp: Number(h.timestamp) }, meta, source.name, dir);
  return { tape, added: logs.length, calls, builtFrom: source.name };
}

/** The events after the tape's last block, in memory only. `step` rounds the end down, so that runs share downloads. */
export interface Live {
  block: number;
  hash: Hex;
  timestamp: number;
  logs: SlimLog[];
  meta: Meta;
}
export async function eventsSince(tape: Tape, s: Source, step = 1): Promise<Live> {
  const { pinned } = tape.manifest;
  const head = Number(await s.rpc.blockNumber("finalized"));
  const block = Math.max(pinned.block, head - (head % step));
  const h = await s.rpc.getBlockHeader(BigInt(block));
  const at = { block, hash: h.hash, timestamp: Number(h.timestamp) };
  if (block === pinned.block) return { ...at, logs: [], meta: tape.meta };
  const { logs } = await downloadEvents(s, pinned.block + 1, block);
  // Only addresses that the tape has never seen need a look; the others keep what the tape says about them.
  const seen = new Set<string>(addressesIn(tape.logs).all);
  const fresh = await readMeta(s.rpc, logs, BigInt(block), addressesIn(logs).all.filter((a) => !seen.has(a)));
  return { ...at, logs, meta: { contracts: [...tape.meta.contracts, ...fresh.contracts], tokens: { ...fresh.tokens, ...tape.meta.tokens } } };
}
