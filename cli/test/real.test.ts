import { describe, expect, it } from "vitest";
import { exposure } from "../core/exposure.js";
import { toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { readTape } from "../core/tape.js";

/** Facts about real wallets in the saved tape, which an outside review of GATE 3 pointed at. */
const tape = readTape();
const state = reduce(tape.logs.map(toEvent), tape.manifest.pinned.block);
const of = (a: string) => exposure(state, a, tape.manifest.pinned.timestamp, tape.meta);

describe("real wallets", () => {
  it("P4-A1: 0x143BE82D paid 0xeB87a326 through a contract (tx 0x8fdf5c1e…)", () => {
    const TX = "0x8fdf5c1e103d83cfd97e7515ebbfdf5182220f8fec3b8607970b9717057c83f7";
    const r = of("0xeb87a326d5a6e6a6f299206b9020eed6d4c6d049").permanentAccess.find((x) => x.account.toLowerCase().startsWith("0x143be82d"))!;
    expect(r.level).toBe("REVIEW");
    expect(r.reasons).toEqual([expect.objectContaining({ code: "probable-payer", example: expect.objectContaining({ tx: TX }) })]);
  });

  it("P4-A3: no wallet that can read values of unknown origin is told 'only you'", () => {
    const contracts = new Set(tape.meta.contracts);
    let shared = 0;
    for (const a of state.handlesOf.keys()) {
      if (!state.transfers.has(a) || contracts.has(a)) continue;
      const e = of(a);
      if (!e.summary.sharedValues.values) continue;
      shared++;
      expect(e.summary.conclusion).not.toContain("only you");
      expect(e.summary.conclusion).toContain("cannot tell whose");
    }
    expect(shared).toBeGreaterThan(300);
  });
});
