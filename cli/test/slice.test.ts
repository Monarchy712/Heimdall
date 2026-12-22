import { describe, expect, it } from "vitest";
import { basis } from "../commands/scan.js";
import { toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { scanReport } from "../core/report.js";
import { readSeed } from "../commands/seed.js";
import { addressesNamed, delegationsOf, holderFile, holdersIn, indexHistory, mergeLogs } from "../core/slice.js";
import { readTape } from "../core/tape.js";
import { readLabels } from "../lib/labels.js";

describe("a holder's file gives the same report as the whole history (P4-D5)", () => {
  const tape = readTape();
  const events = tape.logs.map(toEvent);
  const state = reduce(events, tape.manifest.pinned.block);
  const [asOf, labels] = [basis(tape), readLabels()];
  const wallets = [...state.transfers.keys()].filter((a) => state.handlesOf.has(a)).sort();
  const index = indexHistory(state, tape.logs, events, tape.meta);
  const shared = delegationsOf(index);
  // The planted treasuries hold every kind of finding. The others are spread over all wallets, big and small.
  const some = [...new Set([...Object.values(readSeed()).map((t) => t.address.toLowerCase()), ...wallets.filter((_, i) => i % Math.ceil(wallets.length / 24) === 0)])];
  const early = holdersIn(index).filter((a) => !state.transfers.has(a) && !state.handlesOf.has(a));

  it("for the planted treasuries and 24 real wallets", () => {
    expect(some.length).toBeGreaterThan(24);
    for (const a of [...some, ...early.slice(0, 12)]) {
      const file = JSON.parse(JSON.stringify(holderFile(index, a, asOf, labels)));
      expect(file.logs.length).toBeLessThan(tape.logs.length);
      const all = mergeLogs(file.logs, shared);
      expect(scanReport(a, all.map(toEvent), file.meta, file.asOf, file.labels)).toEqual(scanReport(a, events, tape.meta, asOf, labels));
    }
  });

  it("there is a file for every wallet that only gave a permission so far (P5-A1)", () => {
    expect(early.length).toBeGreaterThan(5);
    const operator = [...state.operators.values()].find((o) => early.includes(o.holder) && o.until > asOf.timestamp)!;
    expect(holderFile(index, operator.holder, asOf, labels).logs.length).toBeGreaterThan(0);
  });

  it("knows every address in an event, and keeps an event once when two lists overlap", () => {
    const l = tape.logs.find((_, i) => events[i]!.kind === "delegate")!;
    const e = events[tape.logs.indexOf(l)]!;
    if (e.kind !== "delegate") throw new Error("not a delegation");
    for (const a of [e.delegator, e.delegate, e.contract]) expect(addressesNamed([l]).has(a)).toBe(true);
    const some = tape.logs.slice(0, 50);
    expect(mergeLogs(some.slice(0, 30), some.slice(20))).toEqual(some);
  });
});
