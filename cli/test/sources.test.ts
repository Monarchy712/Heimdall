import { describe, expect, it } from "vitest";
import { HistoryError } from "../lib/history.js";
import { archiveOf, healthy, type Checked, type Source } from "../lib/sources.js";

const src = (name: string, ok: boolean, openLogs = false): Checked => ({
  source: { name, openLogs } as Source,
  history: { ok, checks: ok ? [] : [{ name: "old code", ok: false, detail: "pruned" }] } as unknown as Checked["history"],
});

describe("choice of RPC", () => {
  it("asks the provider that built the tape about old state, even when a flaky one also passes the guard", () => {
    expect(archiveOf([src("flaky", true), src("builder", true)], "builder").name).toBe("builder");
  });
  it("falls back to any healthy provider, and refuses when there is none", () => {
    expect(archiveOf([src("other", true), src("builder", false)], "builder").name).toBe("other");
    expect(() => archiveOf([src("other", false), src("builder", false)], "builder")).toThrow(HistoryError);
    expect(() => healthy([src("other", true)], true)).toThrow(/open log queries/);
  });
});
