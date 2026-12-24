import { describe, expect, it } from "vitest";
import { toEvent, type Ev } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import type { Basis } from "../core/report.js";
import { exposure } from "../core/exposure.js";
import { result, type Fresh, type Saved } from "../core/load.js";
import { lateValues, mayBeOlder } from "../core/fresh.js";
import { TOPIC } from "../lib/abi.js";
import { low } from "../core/events.js";
import { CHAIN } from "../lib/chains.js";
import { delegationsOf, holderFile, holdersIn, indexHistory, mergeLogs } from "../core/slice.js";
import type { Hex } from "../lib/rpc.js";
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

describe("saved history plus newer events, against the whole history", () => {
  it("gives the same counts, or says that a value may be older", () => {
    const bad: string[] = [];
    let compared = 0, unsure = 0;
    for (let seed = 1; seed <= 4_000; seed++) {
      const { logs, block, text } = world(seed);
      const cut = 1_000 + Math.ceil((block - 1_000) / 2);
      const old = logs.filter((l) => l[0] <= cut);
      const late = logs.filter((l) => l[0] > cut);
      const [oldEv, lateEv, all] = [old, late, logs].map((x) => x.map(toEvent)) as [Ev[], Ev[], Ev[]];
      const x = indexHistory(reduce(oldEv, cut), old, oldEv, m);
      const madeIn = new Map<string, string>();
      for (const e of all) for (const h of e.kind === "allow" ? [e.handle] : e.kind === "public" ? e.handles : e.kind === "transfer" ? [e.amount] : []) if (!madeIn.has(h)) madeIn.set(h, e.hash);
      const whole = reduce(all, block);
      const known = new Set(holdersIn(x));
      for (const name of [...WALLETS, "app", "engine"]) {
        const holder = A(name);
        compared++;
        const file = known.has(holder) ? holderFile(x, holder, basisOf(cut, old.length), {}) : null;
        const mine = late.filter((l, i) => { const e = lateEv[i]!; return l[4] === low(CHAIN.acl) || l[5][0] === TOPIC.OBSERVER_SET || (e.kind === "transfer" && (e.from === holder || e.to === holder)) || (e.kind === "operator" && e.holder === holder); });
        const saved = { holder, index: { asOf: basisOf(cut, old.length) }, delegations: delegationsOf(x), tokens: m.tokens, file } as unknown as Saved;
        const before = reduce(mergeLogs(file?.logs ?? [], delegationsOf(x)).map(toEvent), cut);
        const lv = lateValues(before, mine.map(toEvent), holder, new Set(m.contracts));
        const made = new Map<Hex, Set<Hex>>();
        for (const l of lv) if (l.tx && madeIn.get(l.handle) === l.tx) (made.get(l.tx) ?? made.set(l.tx, new Set()).get(l.tx)!).add(l.handle);
        const fresh: Fresh = { by: "x", block, hash: "0x1", timestamp: NOW, logs: mine, meta: m, unsure: mayBeOlder(lv, made) };
        const page = result(saved, fresh).map;
        const full = exposure(whole, holder, NOW, m);
        if (fresh.unsure.size) { unsure++; continue; }
        // Which function ends an operator depends on the token's newest event layout. If the token is replaced after the
        // snapshot and only strangers have used it since, the page does not know. Then the trial call fails and nothing is sent.
        const move = (e: typeof full) => [e.canMove, e.canMoveLater].map((l) => l.map(({ layout: _, ...m }) => m));
        const key = (e: typeof full) => JSON.stringify([e.tokens, ...move(e), e.observers, e.delegates, e.tokenLevelReaders, e.delegatesOfOthers, e.public, e.permanentAccess.map((r) => [r.account, r.level, r.review, r.expected, r.currentBalanceOf]), e.summary]);
        if (key(page) !== key(full)) bad.push(`seed ${seed}, ${name}, cut ${cut - 1_000}: ${text.join("; ")}\n   whole ${key(full)}\n   page  ${key(page)}`);
      }
    }
    expect(bad.sort((p, q) => p.length - q.length).slice(0, 5)).toEqual([]);
    expect(unsure / compared).toBeLessThan(0.12); // 2,058 of 24,000: "may be older" must not become the answer to everything
  });
});
