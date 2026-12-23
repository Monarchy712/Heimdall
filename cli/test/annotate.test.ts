import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { annotation, onGithub } from "../lib/annotate.js";
import { registerSecret } from "../lib/env.js";

/** The log of a run needs a sign-in, its annotations do not. So the reason of a failure has to be one, and hold no secret. */
describe("the reason of a failed run, for everybody to read (P7-A)", () => {
  it("is one line, holds no address, no secret, and no second command", () => {
    registerSecret("s3cret-token-of-a-provider");
    const line = annotation("error", "Stopped: a, b", "100% wrong at https://node.example.io/v1/abc?key=1, s3cret-token-of-a-provider\n::set-output name=a::b\r\n::error::x\u2028::warning::y");
    expect(line).toBe("::error title=Stopped%3A a%2C b::100%25 wrong at <address> <redacted> ::set-output name=a::b ::error::x ::warning::y\n");
    expect(line.trimEnd()).not.toMatch(/[\r\n\u2028]/); // a command counts only at the start of a line
    expect(annotation("error", "t", "x".repeat(9_999)).length).toBeLessThan(1_600);
  });
  it("tests on GitHub do not write any: what they provoke on purpose is no failure of the run", () => {
    expect(onGithub({ GITHUB_ACTIONS: "true" })).toBe(true);
    expect(onGithub({ GITHUB_ACTIONS: "true", VITEST: "true" })).toBe(false);
    expect(onGithub({})).toBe(false);
  });

  /** The real commands of the workflow, in a process of their own. */
  const cli = (args: string[], github: boolean) =>
    new Promise<{ code: number | null; lines: string[] }>((done) => {
      const { VITEST: _v, GITHUB_ACTIONS: _g, ...env } = process.env;
      const p = spawn(process.execPath, ["--import", "tsx", "cli/index.ts", ...args], { env: { ...env, ...(github ? { GITHUB_ACTIONS: "true" } : {}) }, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => done({ code, lines: err.split("\n").filter((l) => l.startsWith("::")) }));
    });
  it("`site data` says why it stopped, and only on GitHub", async () => {
    const server = createServer((_q, r) => r.writeHead(503).end("::error::from outside")).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const args = ["site", "data", "--out", mkdtempSync(join(tmpdir(), "heimdall-note-")), "--published", `http://127.0.0.1:${(server.address() as AddressInfo).port}/`];
    const [on, off] = await Promise.all([cli(args, true), cli(args, false)]);
    server.close();
    expect(on).toEqual({ code: 2, lines: ["::error title=Heimdall stopped::the published site answered HTTP 503 for data/tape/manifest.json"] });
    expect(off).toEqual({ code: 2, lines: [] });
  }, 60_000);
  it("`site check` says how many leaks it found, and not which", async () => {
    const dir = mkdtempSync(join(tmpdir(), "heimdall-note-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets/a.js"), `u="https://bsc.other.io/v2/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"`);
    expect(await cli(["site", "check", dir], true)).toEqual({ code: 2, lines: ["::error title=Heimdall stopped::1 possible leaks. Do not publish."] });
  }, 60_000);
});
