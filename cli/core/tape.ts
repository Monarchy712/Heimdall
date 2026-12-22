import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";
import type { Addr } from "./events.js";

/**
 * The tape: every ACL event since deployment plus every ERC-7984 transfer, operator and observer event, in chain order,
 * up to one finalized block. One JSON array per line, gzipped in append-only segments.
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
  const texts: Buffer[] = [];
  for (const s of manifest.segments) {
    if (s.from !== next) throw new TapeError(`the tape has a gap: expected block ${next}, segment starts at ${s.from}`);
    next = s.to + 1;
    texts.push(gunzipSync(readFileSync(join(dir, s.file))));
  }
  if (next !== manifest.pinned.block + 1) throw new TapeError(`the tape ends at block ${next - 1}, not at its pinned block ${manifest.pinned.block}`);
  if (sha(texts) !== manifest.sha256) throw new TapeError("the tape's events do not match its hash: the files were changed or damaged");
  const metaText = readFileSync(join(dir, manifest.meta.file));
  if (sha([metaText]) !== manifest.meta.sha256) throw new TapeError(`${manifest.meta.file} does not match its hash`);
  const logs: SlimLog[] = [];
  for (const t of texts) for (const l of t.toString("utf8").split("\n")) if (l) logs.push(JSON.parse(l) as SlimLog);
  if (logs.length !== manifest.events) throw new TapeError(`the tape holds ${logs.length} events, its manifest says ${manifest.events}`);
  return { manifest, logs, meta: JSON.parse(metaText.toString("utf8")) as Meta };
}

/** Append a segment (or start a tape). The manifest is written last, so an interrupted write leaves the old tape valid. */
/** Every provider that supplied a part of the tape. None of them is independent of it (ADR-012). */
export const builders = (m: Pick<Manifest, "builtFrom">): string[] => m.builtFrom.split(", ");

export function appendSegment(old: Tape | null, add: SlimLog[], pinned: Manifest["pinned"], meta: Meta, builtFrom: string, dir = TAPE_DIR): Tape {
  mkdirSync(dir, { recursive: true });
  const from = old ? old.manifest.pinned.block + 1 : Number(CHAIN.aclDeployBlock);
  const file = `events-${from}-${pinned.block}.ndjson.gz`;
  writeFileSync(join(dir, file), gzipSync(add.map(line).join(""), { level: 9 }));
  const metaText = JSON.stringify(meta, null, 1) + "\n";
  const metaFile = `meta-${pinned.block}.json`;
  writeFileSync(join(dir, metaFile), metaText);
  const logs = old ? [...old.logs, ...add] : add;
  const manifest: Manifest = {
    format: 1,
    chainId: CHAIN.id,
    acl: CHAIN.acl.toLowerCase() as Addr,
    fromBlock: Number(CHAIN.aclDeployBlock),
    pinned,
    events: logs.length,
    sha256: hashLogs(logs),
    meta: { file: metaFile, sha256: sha([metaText]) },
    segments: [...(old?.manifest.segments ?? []), { file, from, to: pinned.block, events: add.length }],
    builtFrom: [...new Set([...(old ? builders(old.manifest) : []), builtFrom])].join(", "),
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  if (old && old.manifest.meta.file !== metaFile) rmSync(join(dir, old.manifest.meta.file), { force: true });
  return { manifest, logs, meta };
}

/**
 * Write a whole tape into an empty folder. Up to `KEEP` segments stay as they are, and all later ones become one, so that
 * an hourly update does not leave thousands of files. The hash covers the lines only, so it stays the same.
 */
export function writeTape(t: Tape, dir: string): Tape {
  const tape = mergeSegments(t);
  mkdirSync(dir, { recursive: true });
  let i = 0;
  for (const s of tape.manifest.segments) writeFileSync(join(dir, s.file), gzipSync(tape.logs.slice(i, (i += s.events)).map(line).join(""), { level: 9 }));
  writeFileSync(join(dir, tape.manifest.meta.file), JSON.stringify(tape.meta, null, 1) + "\n");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(tape.manifest, null, 2) + "\n");
  return tape;
}
const KEEP = 6;
export function mergeSegments(t: Tape): Tape {
  const segments = t.manifest.segments;
  if (segments.length <= KEEP) return t;
  const [first, rest] = [segments.slice(0, KEEP - 1), segments.slice(KEEP - 1)];
  const [from, to] = [rest[0]!.from, rest.at(-1)!.to];
  const one: Segment = { file: `events-${from}-${to}.ndjson.gz`, from, to, events: rest.reduce((n, s) => n + s.events, 0) };
  return { ...t, manifest: { ...t.manifest, segments: [...first, one] } };
}
