import { describe, expect, it } from "vitest";
import { basis } from "../commands/scan.js";
import { toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { scanReport } from "../core/report.js";
import { readSeed } from "../commands/seed.js";
import { holderFile } from "../core/slice.js";
import { readTape } from "../core/tape.js";
import { readLabels } from "../lib/labels.js";

describe("a holder's file gives the same report as the whole history (P4-D5)", () => {
  const tape = readTape();
  const events = tape.logs.map(toEvent);
  const state = reduce(events, tape.manifest.pinned.block);
  const [asOf, labels] = [basis(tape), readLabels()];
  const wallets = [...state.transfers.keys()].filter((a) => state.handlesOf.has(a)).sort();
  // The planted treasuries hold every kind of finding. The others are spread over all wallets, big and small.
  const some = [...new Set([...Object.values(readSeed()).map((t) => t.address.toLowerCase()), ...wallets.filter((_, i) => i % Math.ceil(wallets.length / 24) === 0)])];

  it("for the planted treasuries and 24 real wallets", () => {
    expect(some.length).toBeGreaterThan(24);
    for (const a of some) {
      const file = JSON.parse(JSON.stringify(holderFile(state, tape.logs, events, a, asOf, tape.meta, labels)));
      expect(file.logs.length).toBeLessThan(tape.logs.length);
      expect(scanReport(a, file.logs.map(toEvent), file.meta, file.asOf, file.labels)).toEqual(scanReport(a, events, tape.meta, asOf, labels));
    }
  });
});
