import { describe, expect, it } from "vitest";
import { toEvent, type Ev } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { scanReport, type Basis } from "../core/report.js";
import { delegationsOf, holderFile, holdersIn, indexHistory, mergeLogs } from "../core/slice.js";
import type { SlimLog } from "../lib/windows.js";
import { A, encode, FOREVER, meta, World } from "./world.js";

/** Small deterministic random numbers. */
const rng = (seed: number) => () => {
  let t = (seed = (seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const TOKENS = ["T", "U", "fake"];
const CONTRACTS = ["T", "U", "fake", "app", "engine"];
const WALLETS = ["w1", "w2", "w3", "w4"];
const ALL = [...WALLETS, "app", "engine"];
const NOW = 1_002_000;

function world(seed: number): { logs: SlimLog[]; block: number; text: string[] } {
  const r = rng(seed * 7919 + 1);
  for (let i = 0; i < 5; i++) r();
  const pick = <T>(xs: T[]) => xs[Math.floor(Math.abs(r()) * xs.length) % xs.length]!;
  const w = new World();
  const text: string[] = [];
  const handles = ["h1", "h2", "h3", "cap1", "cap2"];
  const steps = 3 + Math.floor(Math.abs(r()) * 8);
  let n = 0;
  for (let i = 0; i < steps; i++) {
    const k = Math.floor(Math.abs(r()) * 9);
    const say = (s: string) => text.push(s);
    if (k <= 1) { const [t, a, b] = [pick(TOKENS), pick([...ALL, "0"]), pick([...ALL, "0"])]; const h = `a${n++}`; handles.push(h, `${a}:${h}`, `${b}:${h}`); w.transfer(t, a, b, h); say(`transfer ${t} ${a}->${b} ${h}`); }
    else if (k === 2) { const [c, a, h] = [pick([...ALL, ...TOKENS]), pick([...ALL, ...TOKENS]), pick(handles)]; w.tx((x) => x.allow(c, a, h)); say(`allow ${c} ${a} ${h}`); }
    else if (k === 3) { const [t, a, o, l] = [pick(TOKENS), pick([...ALL, "0"]), pick(ALL), pick([null, null, "cap1", "cap2", pick(handles)])]; const u = pick([0, NOW - 5_000, 2 ** 48 - 1]); w.tx((x) => x.operator(t, a, o, u, l)); say(`operator ${t} ${a} ${o} ${u} ${l}`); }
    else if (k === 4) { const [t, a, o] = [pick(TOKENS), pick([...ALL, "0"]), pick([...ALL, "0"])]; w.tx((x) => x.observer(t, a, "0", o)); say(`observer ${t} ${a} ${o}`); }
    else if (k === 5) { const [d, e, c, x] = [pick([...ALL, ...TOKENS]), pick(ALL), pick(["*", ...TOKENS, "app"]), pick([0n, FOREVER])]; w.tx((y) => y.delegate(d, e, c, x)); say(`delegate ${d} ${e} ${c} ${x}`); }
    else if (k === 6) { const [c, h, h2] = [pick(ALL), pick(handles), pick(handles)]; w.tx((x) => x.open(c, h, h2)); say(`public ${c} ${h} ${h2}`); }
    else if (k === 7) { const [t, a, b, h] = [pick(TOKENS), pick(ALL), pick(ALL), pick(handles)]; w.tx((x) => x.transferEvent(t, a, b, h)); say(`bare transfer ${t} ${a}->${b} ${h}`); }
    else { const [t, a, o, l] = [pick(TOKENS), pick(ALL), pick(ALL), pick(["cap1", "cap2"])]; w.tx((x) => x.allow(t, t, l).allow(t, a, l).allow(t, o, l).operator(t, a, o, 2 ** 48 - 1, l)); say(`limited ${t} ${a} ${o} ${l}`); }
  }
  return { logs: w.events.map((e: Ev) => encode(e)), block: w.block, text };
}
const m = meta(CONTRACTS, TOKENS);
const basisOf = (block: number, events: number): Basis => ({ chainId: 97, block, blockHash: "0x1", timestamp: NOW, tapeSha256: "x", metaSha256: "x", events });

describe("the slice against the whole history", () => {
  it("gives the same report in 4,000 random worlds", () => {
    const bad: string[] = [];
    let compared = 0;
    const kinds: Record<string, number> = {};
    for (let seed = 1; seed <= 4_000; seed++) {
      const { logs, block, text } = world(seed);
      const events = logs.map(toEvent);
      for (const t of text) kinds[t.split(" ")[0]!] = (kinds[t.split(" ")[0]!] ?? 0) + 1;
      const s = reduce(events, block);
      const x = indexHistory(s, logs, events, m);
      const asOf = basisOf(block, logs.length);
      const shared = delegationsOf(x);
      for (const a of holdersIn(x)) {
        compared++;
        const f = holderFile(x, a, asOf, {});
        const small = scanReport(a, mergeLogs(f.logs, shared).map(toEvent), f.meta, asOf);
        const all = scanReport(a, events, m, asOf);
        if (small.hashes.report !== all.hashes.report) bad.push(`seed ${seed}, ${[...ALL, ...TOKENS].find((n) => A(n) === a)}: ${text.join("; ")}\n   whole ${all.summary.conclusion}\n   slice ${small.summary.conclusion}`);
      }
    }
    expect(bad.sort((p, q) => p.length - q.length).slice(0, 6)).toEqual([]);
  });
});
