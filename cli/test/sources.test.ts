import { describe, expect, it } from "vitest";
import { connect } from "../commands/verify.js";
import { CHAIN } from "../lib/chains.js";
import { HistoryError } from "../lib/history.js";
import { healthy, type Checked, type Source } from "../lib/sources.js";
import { tapeOf } from "./world.js";

const checked = (name: string, ok: boolean, openLogs = false): Checked => ({
  source: { name, openLogs } as Source,
  history: { ok, checks: ok ? [] : [{ name: "old code", ok: false, detail: "pruned" }] } as unknown as Checked["history"],
});
/** A provider that holds full history, or none. */
const src = (name: string, full: boolean, openLogs = false): Source =>
  ({
    name,
    openLogs,
    window: 1_000n,
    cache: ".cache/none",
    concurrency: 1,
    rpc: {
      getCode: async (_a: string, b: bigint) => (full && b >= CHAIN.aclDeployBlock ? "0x60" : "0x"),
      getLogs: async () => (full ? [{}] : []),
      blockNumber: async () => 50_000n,
    },
  }) as unknown as Source;

describe("choice of RPC", () => {
  it("refuses when no provider holds history, or serves the queries a tape needs", () => {
    expect(healthy([checked("a", false), checked("b", true)]).name).toBe("b");
    expect(() => healthy([checked("other", false)])).toThrow(HistoryError);
    expect(() => healthy([checked("other", true)], true)).toThrow(/open log queries/);
  });

  it("asks independent providers first and the one that built the tape last (ADR-012)", async () => {
    const p = await connect([src("flaky", true), src("builder", true, true)], tapeOf([], 1_010, { contracts: [], tokens: {} }), [src("public", true), src("pruned", false)]);
    expect(p.states.map((s) => [s.name, s.independent, s.since])).toEqual([["flaky", true, 42_000], ["public", true, undefined], ["flaky", true, undefined], ["builder", false, undefined]]);
    expect(p.receipts.map((s) => [s.name, s.independent])).toEqual([["public", true], ["flaky", true], ["builder", false]]);
    expect(p.logs?.name).toBe("flaky");
  });

  it("knows that a single configured provider is not independent of the tape it built", async () => {
    const p = await connect([src("builder", true, true)], tapeOf([], 1_010, { contracts: [], tokens: {} }), []);
    expect(p.states.map((s) => s.independent)).toEqual([false]);
    expect(p.logs).toBeNull();
    await expect(connect([src("a", false)], tapeOf([], 1_010, { contracts: [], tokens: {} }), [])).rejects.toThrow(HistoryError);
  });
});
