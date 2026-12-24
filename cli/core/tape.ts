import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";
import type { Addr } from "./events.js";
import { pack, unpack, type Packed } from "./pack.js";

/**
 * The tape: every ACL event since deployment plus every ERC-7984 transfer, operator and observer event, in chain order,
 * up to one finalized block. One JSON array per line, gzipped in append-only segments. The published site holds the same
 * events in a smaller form (pack.ts).
 *
 * `sha256` covers the uncompressed lines of all segments together, so it does not depend on the gzip version or on how
 * many updates the tape went through: anyone who downloads the same blocks gets the same hash.
 */
export const TAPE_DIR = "data/tape";

export interface Segment {
  file: string;
  from: number;
  to: number;
  events: number;
}
/** Facts about addresses at the pinned block: they decide wording and which app values count as the holder's. */
export interface Meta {
  /** accounts that have contract code */
  contracts: Addr[];
  tokens: Record<Addr, { symbol: string; decimals: number | null }>;
}
export interface Manifest {
  format: 1;
  chainId: number;
  acl: Addr;
  fromBlock: number;
  pinned: { block: number; hash: Hex; timestamp: number };
  events: number;
  /** of the uncompressed event lines, all segments in order */
  sha256: string;
  meta: { file: string; sha256: string };
  segments: Segment[];
  /** names of the environment variables whose RPCs supplied the segments, joined by ", "; not part of any hash */
  builtFrom: string;
}
export interface Tape {
  manifest: Manifest;
  logs: SlimLog[];
  meta: Meta;
}

export class TapeError extends Error {}

const line = (l: SlimLog) => JSON.stringify(l) + "\n";
/** A segment on disk: lines in the repository, the small form on the published site. The hash is of the lines in both cases. */
const PACKED = ".packed.json.gz";
/** One string for all equal ones: a list of millions of events then needs a third of the memory. */
function sharing(): (l: SlimLog) => SlimLog {
  const seen = new Map<string, string>();
  const one = <T extends string>(x: T): T => {
    const y = seen.get(x);
    if (y === undefined) seen.set(x, x);
    return (y ?? x) as T;
  };
  return (l) => [l[0], l[1], l[2], one(l[3]), one(l[4]), l[5].map(one), one(l[6])];
}
function readSegment(path: string, share: (l: SlimLog) => SlimLog): SlimLog[] {
  const text = gunzipSync(readFileSync(path)).toString("utf8");
  if (path.endsWith(PACKED)) {
    try {
      return unpack(JSON.parse(text) as Packed);
    } catch (e) {
      throw new TapeError(`the tape's events do not match its hash: the files were changed or damaged (${(e as Error).message})`);
    }
  }
  const logs: SlimLog[] = [];
  for (let i = 0; i < text.length; ) {
    const end = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
    if (end > i) logs.push(share(JSON.parse(text.slice(i, end)) as SlimLog));
    i = end + 1;
  }
  return logs;
}
const sha = (parts: Iterable<string | Buffer>) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest("hex");
};
export const hashLogs = (logs: SlimLog[]) => {
  const h = createHash("sha256");
  for (const l of logs) h.update(line(l));
  return h.digest("hex");
};

export function readManifest(dir = TAPE_DIR): Manifest | null {
  const p = join(dir, "manifest.json");
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as Manifest) : null;
}

/** Load the tape and check it against its manifest. Throws rather than return events that were changed on disk. */
export function readTape(dir = TAPE_DIR): Tape {
  const manifest = readManifest(dir);
  if (!manifest) throw new TapeError(`no tape in ${dir}; run: npm run heimdall -- tape update`);
  if (manifest.chainId !== CHAIN.id || manifest.acl !== CHAIN.acl.toLowerCase()) throw new TapeError("the tape is for another chain or ACL");
  let next = manifest.fromBlock;
  let logs: SlimLog[] = [];
  const share = sharing();
  for (const s of manifest.segments) {
    if (s.from !== next) throw new TapeError(`the tape has a gap: expected block ${next}, segment starts at ${s.from}`);
    next = s.to + 1;
    logs = logs.concat(readSegment(join(dir, s.file), share));
  }
  if (next !== manifest.pinned.block + 1) throw new TapeError(`the tape ends at block ${next - 1}, not at its pinned block ${manifest.pinned.block}`);
  if (hashLogs(logs) !== manifest.sha256) throw new TapeError("the tape's events do not match its hash: the files were changed or damaged");
  const text = readFileSync(join(dir, manifest.meta.file));
  if (sha([text]) !== manifest.meta.sha256) throw new TapeError(`${manifest.meta.file} does not match its hash`);
  if (logs.length !== manifest.events) throw new TapeError(`the tape holds ${logs.length} events, its manifest says ${manifest.events}`);
  return { manifest, logs, meta: JSON.parse(text.toString("utf8")) as Meta };
}

/** Every provider that supplied a part of the tape. None of them is independent of it (ADR-012). */
export const builders = (m: Pick<Manifest, "builtFrom">): string[] => m.builtFrom.split(", ");

/** The tape with more events, in memory only. */
export function append(old: Tape | null, add: SlimLog[], pinned: Manifest["pinned"], meta: Meta, builtFrom: string): Tape {
  const from = old ? old.manifest.pinned.block + 1 : Number(CHAIN.aclDeployBlock);
  const logs = old ? old.logs.concat(add) : add;
  const manifest: Manifest = {
    format: 1,
    chainId: CHAIN.id,
    acl: CHAIN.acl.toLowerCase() as Addr,
    fromBlock: Number(CHAIN.aclDeployBlock),
    pinned,
    events: logs.length,
    sha256: hashLogs(logs),
    meta: { file: `meta-${pinned.block}.json`, sha256: sha([metaText(meta)]) },
    segments: [...(old?.manifest.segments ?? []), { file: `events-${from}-${pinned.block}.ndjson.gz`, from, to: pinned.block, events: add.length }],
    builtFrom: [...new Set([...(old ? builders(old.manifest) : []), builtFrom])].join(", "),
  };
  return { manifest, logs, meta };
}
/** The same events with other facts about addresses. */
export const withMeta = (t: Tape, meta: Meta): Tape => ({ ...t, meta, manifest: { ...t.manifest, meta: { ...t.manifest.meta, sha256: sha([metaText(meta)]) } } });
const metaText = (m: Meta) => JSON.stringify(m, null, 1) + "\n";

/** Append a segment (or start a tape) on disk. The manifest is written last, so an interrupted write leaves the old tape valid. */
export function appendSegment(old: Tape | null, add: SlimLog[], pinned: Manifest["pinned"], meta: Meta, builtFrom: string, dir = TAPE_DIR): Tape {
  const tape = append(old, add, pinned, meta, builtFrom);
  const { manifest } = tape;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, manifest.segments.at(-1)!.file), gzipSync(add.map(line).join(""), { level: 9 }));
  writeFileSync(join(dir, manifest.meta.file), metaText(meta));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  if (old && old.manifest.meta.file !== manifest.meta.file) rmSync(join(dir, old.manifest.meta.file), { force: true });
  return tape;
}

/**
 * Write a whole tape into an empty folder, in the small form of the published site. Neighbouring segments become one as
 * long as it stays under `SEGMENT` events, so that frequent updates leave neither thousands of files nor one that no longer
 * fits into a string. A full segment never changes again, so it is copied if the folder `from` has it. The hash covers the
 * lines only, so it stays the same.
 */
export function writeTape(t: Tape, dir: string, from?: string): Tape {
  const tape = mergeSegments(t);
  mkdirSync(dir, { recursive: true });
  let i = 0;
  for (const s of tape.manifest.segments) {
    const logs = [i, (i += s.events)] as const;
    // The reader checks the hash over all events, so a copy that is not what it should be cannot pass.
    if (from && existsSync(join(from, s.file))) copyFileSync(join(from, s.file), join(dir, s.file));
    else writeFileSync(join(dir, s.file), gzipSync(JSON.stringify(pack(tape.logs.slice(...logs))), { level: 9 }));
  }
  writeFileSync(join(dir, tape.manifest.meta.file), metaText(tape.meta));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(tape.manifest, null, 2) + "\n");
  return tape;
}
export const SEGMENT = 250_000;
export function mergeSegments(t: Tape, most = SEGMENT): Tape {
  const segments: Segment[] = [];
  for (const s of t.manifest.segments) {
    const last = segments.at(-1);
    if (last && last.events + s.events <= most) segments[segments.length - 1] = { ...last, to: s.to, events: last.events + s.events };
    else segments.push(s);
  }
  return { ...t, manifest: { ...t.manifest, segments: segments.map((s) => ({ ...s, file: `events-${s.from}-${s.to}${PACKED}` })) } };
}
