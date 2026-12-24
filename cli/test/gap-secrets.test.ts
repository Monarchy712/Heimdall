import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pad } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TOPIC } from "../lib/abi.js";
import { redact, registerSecret, rpcUrlFromEnv } from "../lib/env.js";
import { checkHistory } from "../lib/history.js";
import { account, broadcast } from "../lib/live.js";
import { fetchLogsAdaptive, newFetcherState } from "../lib/logs.js";
import { ACL, mkLog, mockChain } from "./mockchain.js";

/** The well-known keys 2 and 3: examples, and nobody's. */
const key = (n: number) => `0x${"0".repeat(63)}${n}` as const;
const home = process.cwd();
afterEach(() => (process.chdir(home), vi.unstubAllEnvs(), vi.unstubAllGlobals()));

describe("nothing secret in the output", () => {
  it("the address of a provider from the environment, whole and in parts", () => {
    vi.stubEnv("RPC_BSC_TESTNET", "https://my-node.example.org/v2/abcdefghijkl?token=mnopqrstuv");
    const url = rpcUrlFromEnv();
    expect(redact(`x ${url} y`)).toBe("x <redacted> y");
    for (const part of ["my-node.example.org", "abcdefghijkl", "mnopqrstuv"]) expect(redact(`failed: my-node.example.org, /v2/abcdefghijkl, mnopqrstuv`)).not.toContain(part);
  });
  it("a secret that begins like another one leaves no rest", () => {
    registerSecret("shared-start");
    registerSecret("shared-start-and-the-rest");
    expect(redact("shared-start-and-the-rest")).toBe("<redacted>");
  });
  it("the key of a test wallet", () => {
    vi.stubEnv("HEIMDALL_TEST_KEY_GAP", key(2));
    account("GAP");
    expect(redact(`error with ${key(2)}`)).toBe("error with <redacted>");
  });
});

it("the command line sends nothing from a wallet that is kept, and asks no provider first", async () => {
  const dir = mkdtempSync(join(tmpdir(), "heimdall-gap-"));
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data/seed.json"), JSON.stringify({ KEPT: { address: privateKeyToAccount(key(3)).address, reserved: "the video" } }));
  process.chdir(dir);
  vi.stubEnv("HEIMDALL_TEST_KEY_KEPT", key(3));
  vi.stubEnv("RPC_BSC_TESTNET", "http://rpc.invalid");
  const fetch = vi.fn(async () => Promise.reject(new Error("no network in this test")));
  vi.stubGlobal("fetch", fetch);
  await expect(broadcast("KEPT", ACL, "0x")).rejects.toThrow(/KEPT is kept for the video/);
  expect(fetch).not.toHaveBeenCalled();
});

it("the history guard refuses a node that shows today's code for a block before the contract existed", async () => {
  const logs = [mkLog(500n, [TOPIC.UPGRADED, pad("0x01")])];
  const r = await checkHistory(mockChain(logs, { deployBlock: 499n }), ACL, 500n);
  expect([r.ok, r.checks.map((c) => c.ok)]).toEqual([false, [true, false, true]]);
});

it("a provider without free requests for hours is asked once, not again and again", async () => {
  let asked = 0;
  const rpc = { getLogs: async () => (asked++, Promise.reject(new Error("it has no free requests left for 300 minutes"))) } as never;
  await expect(fetchLogsAdaptive(rpc, { topics: [] }, 1n, 9n, newFetcherState(), { sleep: async () => {} })).rejects.toThrow(/no free requests/);
  expect(asked).toBe(1);
});
