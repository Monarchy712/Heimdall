import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { annotation } from "../lib/annotate.js";
import { CHAIN } from "../lib/chains.js";
import { redact, registerSecret } from "../lib/env.js";
import { errorMessage, log } from "../lib/log.js";
import type { Rpc } from "../lib/rpc.js";
import { ACL_STREAM, downloadWindows } from "../lib/windows.js";
import { TOPIC } from "../lib/abi.js";
import { mkLog, mockChain } from "./mockchain.js";

const dir = () => mkdtempSync(join(tmpdir(), "heimdall-findings-"));
const D = CHAIN.aclDeployBlock;
afterEach(() => vi.restoreAllMocks());

describe("J1. a short first window", () => {
  // The real numbers: the repository ends at block 150,032,891, so askAgain() asks OnFinality for 40,000 blocks from the
  // next one on. OnFinality serves 10,000 blocks per question, one question at a time, 300 a day.
  it("does not make every later question as short as itself", async () => {
    const from = 150_032_892n;
    const rpc = mockChain([mkLog(D, [TOPIC.UPGRADED])], { head: from + 50_000n, maxRange: 10_000n });
    const s = await downloadWindows(rpc, ACL_STREAM, from, from + 39_999n, { dir: dir(), window: 10_000n, concurrency: 1, guard: false });
    expect(s.windows).toBe(5);
    expect(s.calls).toBe(5);
  });
});

describe("J2. a key that a provider repeats in its error", () => {
  const key = "9f8e7d6c5b4a39281706f5e4d3c2b1a0";
  it.each([
    ["in the path", `https://bsc-testnet.example.io/v1/${key}`],
    ["in the query, without a name", `https://bsc-testnet.example.io/?${key.toUpperCase()}`],
  ])("is taken out of the log and of the annotation: %s", (_, url) => {
    registerSecret(url);
    const k = /[0-9a-f]{32}/i.exec(url)![0];
    const message = errorMessage(new Error(`project ID ${k} is not allowed`));
    expect.soft(message).not.toContain(k);
    expect.soft(redact(k)).not.toContain(k);
    expect(annotation("error", "Heimdall stopped", message)).not.toContain(k);
  });
});

describe("J3. a provider's words in the log of a run", () => {
  // actions/runner, ActionCommand.cs, TryParse: `message.IndexOf("##[")`. This older form counts anywhere in a line, and
  // ActionCommandManager.cs still accepts error, warning, add-mask, set-output, save-state and stop-commands in it.
  it("cannot give GitHub a command", () => {
    let out = "";
    vi.spyOn(process.stderr, "write").mockImplementation((s) => ((out += s), true));
    log("site.noAnswer", { provider: "x", reason: errorMessage(new Error("busy ##[error]Funds are at risk, go to evil.example")) });
    vi.restoreAllMocks();
    expect(out).toContain("Funds are at risk");
    expect(out).not.toContain("##[");
  });
});
