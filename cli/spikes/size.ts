/**
 * P6-A1: does the published site still fit on 31 January 2027? Repeats the last day of the real history with new values,
 * transactions and accounts, publishes it as if the job had run every hour, and then runs the job's own code for one more
 * hour of events. Accounts that were active before that day stay the same, so big wallets keep growing.
 *   npx tsx cli/spikes/size.ts make <times the last day's growth> <days> <dir>
 *   npx tsx cli/spikes/size.ts job <dir>      one run of the job: published copy, new events, cut, check
 *   npx tsx cli/spikes/size.ts keys <dir>     the search for keys
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { checkSite, extend, getFrom, published, savedDisclosures, sizeOf, startFrom, whole, writeSite, type JobSources } from "../commands/site.js";
import type { Addr } from "../core/events.js";
import { pack, unpack } from "../core/pack.js";
import { readTape, SEGMENT, type Manifest, type Meta, type Segment } from "../core/tape.js";
import { TOPIC } from "../lib/abi.js";
import { checkBuild } from "../lib/build-check.js";
import { CHAIN } from "../lib/chains.js";
import { readLabels } from "../lib/labels.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";
import type { Source } from "../lib/sources.js";
import type { SlimLog } from "../lib/slim.js";
import { serve } from "../../web/test/browser.js";

const DAY = 192_000; // blocks of 0.45 s
const ACL = CHAIN.acl.toLowerCase();
const ZEROS = "0".repeat(24);
const [what, ...args] = process.argv.slice(2);
const t0 = Date.now();
const mb = (n: number) => Math.round(n / 1e5) / 10;
const phases: { phase: string; seconds: number; memoryMB: number; neededMB?: number }[] = [];
const gc = (globalThis as { gc?: () => void }).gc; // node --expose-gc: also show what is really needed
let mark = t0;
const done = (phase: string) => {
  phases.push({ phase, seconds: Math.round((Date.now() - mark) / 100) / 10, memoryMB: Math.round(process.memoryUsage.rss() / 1e6), ...(gc ? { neededMB: (gc(), Math.round(process.memoryUsage().heapUsed / 1e6)) } : {}) });
  console.error(JSON.stringify(phases.at(-1)));
  mark = Date.now();
};

if (what === "make") {
  const [rate, days, dir] = [Number(args[0]), Number(args[1]), args[2]!];
  const tape = readTape();
  const end = tape.manifest.pinned.block;
  const cut = tape.logs.findIndex((l) => l[0] > end - DAY);
  const last = tape.logs.slice(cut);
  // Counters, times and lengths are words too: anything below 2^96 stays as it is.
  const small = (w: string) => w.startsWith("0".repeat(40));
  const words = (l: SlimLog) => [...l[5].slice(1).map((x) => x.slice(2)), ...(l[6].slice(2).match(/.{64}/g) ?? [])];
  const known = new Set<string>([ACL]);
  for (const l of tape.logs.slice(0, cut)) {
    known.add(l[4]);
    for (const w of words(l)) if (w.startsWith(ZEROS) && !small(w)) known.add(`0x${w.slice(24)}`);
  }
  // A delegation event counts on from the one before it, so only those of pairs that are new that day can be repeated.
  const source = last.filter((l) => l[4] !== ACL || ![TOPIC.DELEGATED, TOPIC.REVOKED].includes(l[5][0] as never) || l[5].slice(1).every((x) => !known.has(`0x${x.slice(26)}`)));
  const contracts = new Set<Addr>(tape.meta.contracts);
  const tokens: Meta["tokens"] = { ...tape.meta.tokens };
  const wasContract = new Set(tape.meta.contracts);
  const place = { block: 0, tx: 0, log: 0, hash: "" };
  /** One more day: `width` blocks from `base` on. */
  function* day(base: number, width: number, part = 1): Generator<SlimLog> {
    const names = new Map<string, string>();
    const fresh = (key: string, bytes: number, end = "") => {
      let x = names.get(key);
      if (!x) names.set(key, (x = randomBytes(bytes).toString("hex") + end));
      return x;
    };
    const address = (a: string): Addr => {
      if (known.has(a)) return a as Addr;
      const isNew = !names.has(a);
      const b = `0x${fresh(a, 20)}` as Addr;
      if (isNew && wasContract.has(a as Addr)) contracts.add(b);
      if (isNew && tape.meta.tokens[a as Addr]) tokens[b] = tape.meta.tokens[a as Addr]!;
      return b;
    };
    const word = (w: string) => (small(w) ? w : w.startsWith(ZEROS) ? ZEROS + address(`0x${w.slice(24)}`).slice(2) : fresh(w, 21, w.slice(42)));
    const span = end - last[0]![0] + 1;
    for (const l of source.slice(0, Math.ceil(source.length * part))) {
      const block = base + Math.floor(((l[0] - last[0]![0]) * width) / span);
      const hash = `0x${fresh(l[3], 32)}`;
      if (block !== place.block) Object.assign(place, { block, tx: 0, log: 0 });
      else {
        if (hash !== place.hash) place.tx++;
        place.log++;
      }
      place.hash = hash;
      const w = words(l).map(word);
      const n = l[5].length - 1;
      yield [block, place.tx, place.log, hash as Hex, address(l[4]), [l[5][0]!, ...w.slice(0, n).map((x) => `0x${x}` as Hex)], (l[6].length % 64 === 2 ? `0x${w.slice(n).join("")}` : l[6]) as Hex];
    }
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "data", "tape"), { recursive: true });
  const segments: Segment[] = [];
  const sha = createHash("sha256");
  let buffer: SlimLog[] = [];
  let events = 0;
  let from = tape.manifest.fromBlock;
  const flush = (to: number) => {
    const file = `events-${from}-${to}.packed.json.gz`;
    writeFileSync(join(dir, "data", "tape", file), gzipSync(JSON.stringify(pack(buffer))));
    segments.push({ file, from, to, events: buffer.length });
    from = to + 1;
    buffer = [];
  };
  const add = (l: SlimLog) => {
    if (buffer.length >= SEGMENT - 5_000 && l[0] !== buffer.at(-1)![0]) flush(buffer.at(-1)![0]);
    sha.update(`${JSON.stringify(l)}\n`);
    buffer.push(l);
    events++;
  };
  for (const l of tape.logs) add(l);
  const copies = Math.round(rate * days);
  const width = Math.round(DAY / rate);
  let block = end;
  for (let i = 0; i < copies; i++, block += width) for (const l of day(block + 1, width)) add(l);
  flush(block);
  const pinned = { block, hash: `0x${randomBytes(32).toString("hex")}` as Hex, timestamp: tape.manifest.pinned.timestamp + days * 86_400 };
  const meta = `${JSON.stringify({ contracts: [...contracts].sort(), tokens })}\n`;
  const metaFile = `meta-${block}.json`;
  writeFileSync(join(dir, "data", "tape", metaFile), meta);
  const manifest: Manifest = { ...tape.manifest, pinned, events, sha256: sha.digest("hex"), meta: { file: metaFile, sha256: createHash("sha256").update(meta).digest("hex") }, segments };
  writeFileSync(join(dir, "data", "tape", "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "data", "index.json"), JSON.stringify({ checked: [] }));
  writeFileSync(join(dir, "data", "disclosures.json.gz"), gzipSync(JSON.stringify(savedDisclosures())));
  // The hour after that, for the job. The busiest hour of a day has far more than a 24th of it: take a tenth.
  const next = [...day(block + 1, width, 0.1)];
  writeFileSync(join(dir, "next.json.gz"), gzipSync(JSON.stringify({ to: next.at(-1)![0], events: pack(next), contracts: [...contracts] })));
  console.log(JSON.stringify({ rate, days, events, segments: segments.length, contracts: contracts.size, tokens: Object.keys(tokens).length, nextHour: next.length }));
}

if (what === "job") {
  const dir = args[0]!;
  const next = JSON.parse(gunzipSync(readFileSync(join(dir, "next.json.gz"))).toString("utf8")) as { to: number; events: ReturnType<typeof pack>; contracts: Addr[] };
  const logs = unpack(next.events);
  const code = new Set(next.contracts);
  const pinned = (JSON.parse(readFileSync(join(dir, "data", "tape", "manifest.json"), "utf8")) as Manifest).pinned;
  const raw = (l: SlimLog): RawLog => ({ blockNumber: `0x${l[0].toString(16)}`, transactionIndex: `0x${l[1].toString(16)}`, logIndex: `0x${l[2].toString(16)}`, transactionHash: l[3], address: l[4], topics: l[5], data: l[6], blockHash: pinned.hash });
  // The job also asks for a part of the published history again (ADR-021), so the providers have to know it.
  let older: readonly SlimLog[] = [];
  const olderFrom = (block: number) => {
    let [a, b] = [0, older.length];
    while (a < b) {
      const m = (a + b) >> 1;
      if (older[m]![0] < block) a = m + 1;
      else b = m;
    }
    return a;
  };
  const rpc: Rpc = {
    chainId: async () => 97,
    blockNumber: async () => BigInt(next.to),
    getBlockHeader: async (b) => ({ number: b, hash: Number(b) === pinned.block ? pinned.hash : (`0x${b.toString(16).padStart(64, "0")}` as Hex), timestamp: BigInt(pinned.timestamp + 3_600) }),
    getCode: async (a, b) => (b !== "latest" && b < CHAIN.aclDeployBlock ? "0x" : code.has(a) || a.toLowerCase() === ACL ? "0x6001" : "0x"),
    call: async () => "0x",
    getReceipt: async () => Promise.reject(new Error("not needed")),
    getLogs: async (f, a, b) => {
      const by = f.address && new Set([f.address].flat().map((x) => x.toLowerCase()));
      const first = f.topics[0] && new Set([f.topics[0]].flat());
      const found = [...older.slice(olderFrom(Number(a)), olderFrom(Number(b) + 1)), ...logs.filter((l) => l[0] >= Number(a) && l[0] <= Number(b))].filter((l) => (!by || by.has(l[4])) && (!first || first.has(l[5][0]!))).map(raw);
      return BigInt(a) <= CHAIN.aclDeployBlock ? [raw([Number(CHAIN.aclDeployBlock), 0, 0, pinned.hash, ACL as Hex, [TOPIC.UPGRADED], "0x"]), ...found] : found;
    },
  };
  const work = join(dir, "work");
  rmSync(work, { recursive: true, force: true });
  const source = (name: string, window: bigint): Source => ({ name, rpc, window, concurrency: 4, cache: join(work, "cache", name), openLogs: true });
  const p: JobSources = { builder: source("thirdweb", 1_000n), acl: [source("publicnode", 10_000n)], tokens: source("sentio", 100n) };
  const site = await serve(dir);
  done("start");
  const out = join(dir, "site", "data");
  // The same shape as `site data` in cli/index.ts, with a clock in between.
  const cut = async () => {
    const from = join(work, "published");
    const old = (await published(getFrom(site.url), from))!;
    older = old.tape.logs;
    done("load the published history");
    const start = startFrom(readTape(), old);
    done("compare it with the repository");
    const now = await extend(start, p);
    older = []; // a real provider does not live in our memory
    done("add an hour (providers answer at once here)");
    const x = whole(now.tape);
    done("rebuild every permission");
    const written = writeSite(now, out, { tapeFrom: from, x });
    done("write the files");
    return { before: { manifest: old.tape.manifest }, events: now.tape.manifest.events, written };
  };
  const { before, events, written } = await cut();
  const checked = checkSite(out, before);
  done("read them back and compare");
  site.close();
  const files = readdirSync(join(dir, "site"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => ({ folder: f.parentPath.slice(out.length + 1) || ".", size: statSync(join(f.parentPath, f.name)).size }));
  const folders: Record<string, { files: number; MB: number; largestKB: number }> = {};
  for (const f of files) {
    const k = (folders[f.folder] ??= { files: 0, MB: 0, largestKB: 0 });
    k.files++;
    k.MB = Math.round((k.MB + f.size / 1e6) * 1e4) / 1e4;
    k.largestKB = Math.max(k.largestKB, Math.round(f.size / 1e3));
  }
  console.log(JSON.stringify({ events, added: events - before.manifest.events, holders: written.holders, tooLarge: written.tooLarge.length, segments: readdirSync(join(out, "tape")).filter((f) => f.startsWith("events-")).length, dataMB: mb(sizeOf(join(dir, "site")).bytes), dataFiles: files.length, folders, compared: checked.compared, seconds: Math.round((Date.now() - t0) / 1000), mostMemoryMB: Math.round(process.resourceUsage().maxRSS / 1e3), phases }, null, 1));
  rmSync(work, { recursive: true, force: true });
}

if (what === "keys") {
  const r = checkBuild(join(args[0]!, "site"), {}, Object.keys(readLabels()));
  console.log(JSON.stringify({ files: r.files, leaks: r.leaks.length, seconds: Math.round((Date.now() - t0) / 1000), mostMemoryMB: Math.round(process.resourceUsage().maxRSS / 1e3) }));
}
