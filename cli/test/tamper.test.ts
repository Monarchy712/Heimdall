import { describe as group, expect, it } from "vitest";
import { describe, toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { readTape } from "../core/tape.js";
import { compareLists } from "../core/verify.js";
import { CHAIN } from "../lib/chains.js";
import type { SlimLog } from "../lib/windows.js";

/** Real events: every transaction that gave the test holder access, plus every delegation on the chain. */
const HOLDER = "0x45f1445c0e6359f1b3d9fcdb1175a03baf78ed7d";
const all = readTape().logs;
const txs = new Set(all.filter((l) => l[4] === CHAIN.acl.toLowerCase() && l[5].some((t) => t.endsWith(HOLDER.slice(2)))).map((l) => l[3]));
const logs = all.filter((l) => txs.has(l[3]) || ["delegate", "revoke"].includes(toEvent(l).kind));
const events = logs.map(toEvent);
const names = events.map(describe);
/** Up to 150 events, spread evenly over the list. */
const picks = [...new Set(Array.from({ length: 150 }, (_, i) => Math.floor((i * (logs.length - 2)) / 149)))];

const flip = (hex: string) => (hex.slice(0, -1) + (hex.endsWith("0") ? "1" : "0")) as `0x${string}`;
const alter = (l: SlimLog): SlimLog => (l[6] === "0x" ? [l[0], l[1], l[2], l[3], l[4], [...l[5].slice(0, -1), flip(l[5].at(-1)!)], l[6]] : [l[0], l[1], l[2], l[3], l[4], l[5], flip(l[6])]);

group(`tampering with one of ${logs.length} real events`, () => {
  it("starts from a list that is consistent and equal to itself", () => {
    expect(logs.length).toBeGreaterThan(500);
    expect(reduce(events).problems).toEqual([]);
    expect(compareLists(logs, logs, "x")).toEqual([]);
  });

  it("names the event that was dropped", () => {
    for (const i of picks) expect(compareLists(logs.filter((_, k) => k !== i), logs, "x")).toEqual([expect.objectContaining({ rebuilt: "missing", event: names[i] })]);
  });

  it("names the event that was altered", () => {
    for (const i of picks) {
      const r = compareLists(logs.map((l, k) => (k === i ? alter(l) : l)), logs, "x");
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ rebuilt: "altered", chain: `x has ${names[i]}` });
    }
  });

  it("names the event that was listed twice, without any second source", () => {
    for (const i of picks) {
      const p = reduce([...events.slice(0, i + 1), events[i]!, ...events.slice(i + 1)]).problems;
      expect(p.find((x) => x.code === "duplicate")?.event).toBe(names[i]);
    }
  });

  it("names one of the two events that changed places, without any second source", () => {
    for (const i of picks) {
      const e = [...events];
      [e[i], e[i + 1]] = [e[i + 1]!, e[i]!];
      const p = reduce(e).problems.find((x) => x.code === "order");
      expect([names[i], names[i + 1]]).toContain(p?.event);
    }
  });
});
