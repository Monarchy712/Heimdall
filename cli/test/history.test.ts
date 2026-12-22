import { pad } from "viem";
import { describe, expect, it } from "vitest";
import { TOPIC } from "../lib/abi.js";
import { checkHistory, HistoryError, requireHistory } from "../lib/history.js";
import { ACL, mkLog, mockChain } from "./mockchain.js";

const DEPLOY = 500n;
const logs = [mkLog(DEPLOY, [TOPIC.UPGRADED, pad("0x01")]), mkLog(700n)];

describe("history guard (ADR-003)", () => {
  it("passes on an archive node", async () => {
    const r = await checkHistory(mockChain(logs, { deployBlock: DEPLOY }), ACL, DEPLOY);
    expect(r.ok).toBe(true);
    expect(r.checks).toHaveLength(3);
  });

  it("fails on a pruned node that returns errors", async () => {
    await expect(requireHistory(mockChain(logs, { deployBlock: DEPLOY, prunedBelow: 900n }), ACL, DEPLOY)).rejects.toBeInstanceOf(HistoryError);
  });

  it("fails on a pruned node that silently returns empty results", async () => {
    const r = await checkHistory(mockChain(logs, { deployBlock: DEPLOY, prunedBelow: 900n, pruneMode: "silent" }), ACL, DEPLOY);
    expect(r.checks.map((c) => c.ok)).toEqual([false, true, false]);
  });

  it("fails when only some of the answers come from a pruned backend", async () => {
    const rpc = mockChain(logs, { deployBlock: DEPLOY });
    const inner = rpc.getLogs;
    let n = 0;
    rpc.getLogs = async (f, a, b) => (n++ === 1 ? [] : inner(f, a, b));
    expect((await checkHistory(rpc, ACL, DEPLOY)).ok).toBe(false);
  });
});

describe("history guard and rate limits", () => {
  it("waits out a rate limit instead of calling it missing history", async () => {
    const rpc = mockChain(logs, { deployBlock: DEPLOY });
    const inner = rpc.getCode;
    let n = 0;
    rpc.getCode = async (a, b) => {
      if (n++ < 2) throw new Error("Too Many Requests | status 429");
      return inner(a, b);
    };
    expect((await checkHistory(rpc, ACL, DEPLOY, { waitMs: 1 })).ok).toBe(true);
  });

  it("for logs only, asks again after an explicit refusal but not after an empty answer", async () => {
    const flaky = mockChain(logs, { deployBlock: DEPLOY });
    const inner = flaky.getLogs;
    let n = 0;
    flaky.getLogs = async (f, a, b) => {
      if (n++ < 4) throw new Error("pruned history unavailable");
      return inner(f, a, b);
    };
    expect((await checkHistory(flaky, ACL, DEPLOY, { waitMs: 1, logsOnly: true })).ok).toBe(true);
    const silent = mockChain(logs, { deployBlock: DEPLOY, prunedBelow: 900n, pruneMode: "silent" });
    expect((await checkHistory(silent, ACL, DEPLOY, { waitMs: 1, logsOnly: true })).ok).toBe(false);
  });
});
