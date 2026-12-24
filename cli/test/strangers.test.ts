import { describe, expect, it } from "vitest";
import { load, loadFresh, loadSaved, MAX_GAP, type Provider } from "../core/load.js";
import { TOPIC } from "../lib/abi.js";
import { slim, TOKEN_TOPICS } from "../lib/slim.js";
import type { Hex, RawLog } from "../lib/rpc.js";
import { clock, NEVER, node, siteOf, timeOf } from "./mocksite.js";
import { A, World } from "./world.js";

const holder = A("holder");
const saved = () => new World().transfer("T", "payer", "holder", "a1").tx((t) => t.operator("T", "holder", "op", NEVER)).tx((t) => t.allow("app", "somebody", "v0"));
const word = (a: string): Hex => `0x${a.slice(2).padStart(64, "0")}`;

/** It cannot give all events of these contracts at once, so the page asks the three questions that name the holder. */
const refusing = (p: Provider): Provider => {
  const { getLogs } = p.rpc;
  return { ...p, rpc: { ...p.rpc, getLogs: async (f, a, b) => (f.topics.length === 1 && [f.topics[0]].flat().length === TOKEN_TOPICS.length ? Promise.reject(new Error("response size exceeds the limit")) : getLogs(f, a, b)) } };
};

describe("the new events of a visit, and strangers who fill the lists (P7-F)", () => {
  it("one question instead of three gives the same events, whatever contracts emit", async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) % n;
    const who = [holder, A("x"), A("y"), A("0")];
    let kept = 0;
    let left = 0;
    for (let round = 0; round < 60; round++) {
      const w = saved();
      const cut = w.block + 1;
      const x = new World();
      x.events = [...w.events];
      x.block = cut;
      x.tx((t) => t.allow("NEWTOKEN", "somebody", `n${round}`));
      const head = cut + 6_000;
      const strange: RawLog[] = Array.from({ length: 80 }, (_, i) => {
        // any of the five events, with 0 to 3 more topics; some name the holder with other bits before it, some in capitals, some only in the data
        const t0 = rnd(12) ? TOKEN_TOPICS[rnd(5)]! : TOPIC.TRANSFER_V1;
        const one = (): Hex => {
          const a = who[rnd(4)]!;
          const k = rnd(8);
          return k === 0 ? `0x01${word(a).slice(4)}` : k === 1 ? (`0x${word(a).slice(2).toUpperCase()}` as Hex) : word(a);
        };
        const topics = [t0, ...Array.from({ length: rnd(4) }, one)];
        const data = `0x${Array.from({ length: rnd(12) }, () => one().slice(2)).join("")}` as Hex;
        const block = cut + 2 + rnd(5_900);
        return { address: [A("T"), A("U"), A("NEWTOKEN")][rnd(3)]!, topics, data, blockNumber: `0x${block.toString(16)}`, blockHash: "0x", transactionHash: word(`0x${(round * 1000 + i + 1).toString(16)}`), transactionIndex: "0x1", logIndex: `0x${(i + 5).toString(16)}`, removed: rnd(20) === 0 };
      });
      for (const contracts of [10, null]) {
        const make = () => {
          const n = node("a", x, head, { contracts });
          const { getLogs } = n.rpc;
          n.rpc.getLogs = async (f, a, b) => [
            ...(await getLogs(f, a, b)),
            ...strange.filter((l) => BigInt(l.blockNumber) >= a && BigInt(l.blockNumber) <= b && (!f.address || [f.address].flat().includes(l.address)) && f.topics.length > 0 && f.topics.every((t, i) => t === null || [t].flat().some((y: string) => y.toLowerCase() === l.topics[i]?.toLowerCase()))),
          ];
          return n;
        };
        const s = await loadSaved(holder, siteOf(w, cut));
        const [now, then] = await Promise.all([loadFresh(s, make(), clock(head)), loadFresh(s, refusing(make()), clock(head))]);
        expect(now).toEqual(then);
        kept += now.logs.length;
        left += strange.filter((l) => !l.removed && !now.logs.some((y) => y[3] === slim(l)[3])).length;
      }
    }
    expect(kept).toBeGreaterThan(500);
    expect(left).toBeGreaterThan(500);
  });

  // 60,000 events of a contract that is no token but once looked like one. None of them names the holder.
  const flood = (n: number) => {
    const w = saved();
    const cut = w.block + 1;
    const x = new World();
    x.events = [...w.events];
    x.block = cut;
    x.tx((t) => t.operator("T", "holder", "thief", NEVER));
    const head = cut + 4_000;
    const one = (i: number): RawLog => ({ address: A("U"), topics: [TOPIC.OPERATOR_V1, word(A("x")), word(A("y"))], data: word("0x01"), blockNumber: `0x${(cut + 3).toString(16)}`, blockHash: `0x${"0".repeat(64)}`, transactionHash: word("0x05"), transactionIndex: "0x1", logIndex: `0x${i.toString(16)}`, removed: false });
    const spam = Array.from({ length: n }, (_, i) => one(i));
    const bytes = { n: 0 };
    const make = (name: string) => {
      const p = node(name, x, head);
      const { getLogs } = p.rpc;
      p.rpc.getLogs = async (f, a, b) => {
        const all = [...(await getLogs(f, a, b)), ...(f.topics.length ? spam.filter((l) => BigInt(l.blockNumber) >= a && BigInt(l.blockNumber) <= b && f.topics.every((t, i) => t === null || [t].flat().some((y) => y === l.topics[i]))) : [])];
        const size = JSON.stringify(all).length;
        bytes.n += size;
        if (size > 25_000_000) throw new Error("response size exceeds the limit"); // ASSUMPTION: some limit of the provider, or the page's 20 seconds
        return all;
      };
      return p;
    };
    return { w, cut, head, make, bytes };
  };
  it("a stranger's events that do not name the holder cost the holder nothing", async () => {
    const f = flood(60_000);
    const s = await loadSaved(holder, siteOf(f.w, f.cut));
    const now = await loadFresh(s, f.make("a"), clock(f.head)).then(() => "ok", (e: Error) => e.message);
    // One answer that is too large, and then small ones.
    expect({ now, bytes: f.bytes.n }).toEqual({ now: "ok", bytes: expect.toSatisfy((n: number) => n > 25_000_000 && n < 45_000_000) });
  });
  it("a stranger cannot bring the page of everybody to 'not up to date'", async () => {
    const f = flood(60_000);
    const v = await load(holder, siteOf(f.w, f.cut), { events: ["a", "b", "c"].map(f.make), views: [node("v", f.w, f.head)] }, undefined, clock(f.head));
    expect(v.phase).toBe("current");
  });

  it("one provider that names a block far ahead does not keep the others from being asked", async () => {
    const w = saved();
    const cut = w.block + 1;
    const head = cut + 100;
    const far = node("far", w, head);
    far.rpc.blockNumber = async () => BigInt(cut + MAX_GAP + 10);
    far.rpc.getBlockHeader = async (n) => ({ number: n, hash: `0x${n.toString(16).padStart(64, "0")}`, timestamp: BigInt(timeOf(Math.min(Number(n), head))) });
    const v = await load(holder, siteOf(w, cut), { events: [far, node("good", w, head)], views: [node("v", w, head)] }, undefined, clock(head));
    expect({ phase: v.phase, text: v.stale?.text ?? null }).toEqual({ phase: "current", text: null });
  });
});
