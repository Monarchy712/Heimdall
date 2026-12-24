import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initWallets } from "../commands/wallets.js";
import { connect } from "../commands/verify.js";
import { CHAIN } from "../lib/chains.js";
import { redact, registerSecret } from "../lib/env.js";
import { publicSources, sameProvider, sources, type Source } from "../lib/sources.js";
import { PUBLIC_RPCS } from "../lib/public-rpcs.js";
import { tapeOf } from "./world.js";

/** The command line as a person starts it. All keys and URLs here are invented, and every server is on this computer. */
const SHOWCASE = "0xb00C0F7a9CeeF24c0BaCE8F1c13b472daB59aCe9";
const KEY = "INVENTED0123456789abcdef";
function run(cmd: string, args: string[], env: Record<string, string> = {}) {
  const { RPC_BSC_TESTNET: _a, RPC_BSC_TESTNET_2: _b, ...clean } = process.env;
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    // Empty values keep the .env of this folder out: the tests must not ask a real provider.
    const p = spawn(cmd, args, { env: { ...clean, RPC_BSC_TESTNET: "", RPC_BSC_TESTNET_2: "", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let [out, err] = ["", ""];
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => done({ code, out, err }));
  });
}
const cli = (args: string[], env?: Record<string, string>) => run("node_modules/.bin/tsx", ["cli/index.ts", ...args], env);

type Reply = (method: string, params: any[], path: string) => unknown;
let reply: Reply;
let server: Server;
let base = "";
const q = (n: bigint) => `0x${n.toString(16)}`;
const word = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;
const { pinned } = JSON.parse(readFileSync("data/tape/manifest.json", "utf8"));
/** A provider of chain 97 with the whole history and no new events. */
const healthyChain = (openLogs = true): Reply => (method, p) => {
  const head = BigInt(pinned.block) + 500n;
  const at = (t: string) => (t === "latest" || t === "finalized" ? head : BigInt(t));
  if (method === "eth_chainId") return "0x61";
  if (method === "eth_getBlockByNumber") return { number: q(at(p[0])), hash: at(p[0]) === BigInt(pinned.block) ? pinned.hash : word(at(p[0])), timestamp: q(BigInt(pinned.timestamp)) };
  if (method === "eth_getCode") return at(p[1]) >= CHAIN.aclDeployBlock ? "0x6001" : "0x";
  if (method !== "eth_getLogs") return "0x";
  if (!p[0].address && !openLogs) throw new Error("please specify an address in your request");
  const has = BigInt(p[0].fromBlock) <= CHAIN.aclDeployBlock && BigInt(p[0].toBlock) >= CHAIN.aclDeployBlock;
  return has ? [{ address: CHAIN.acl.toLowerCase(), topics: [p[0].topics[0]], data: "0x", blockNumber: q(CHAIN.aclDeployBlock), blockHash: word(1n), transactionHash: word(1n), transactionIndex: "0x0", logIndex: "0x0" }] : [];
};
beforeAll(async () => {
  server = createServer((r, s) => {
    let b = "";
    r.on("data", (d) => (b += d));
    r.on("end", () => {
      const one = (x: any) => {
        try {
          return { jsonrpc: "2.0", id: x.id, result: reply(x.method, x.params, r.url!) };
        } catch (e) {
          return { jsonrpc: "2.0", id: x.id, error: { code: -32001, message: (e as Error).message } };
        }
      };
      const j = JSON.parse(b);
      s.setHeader("content-type", "application/json");
      s.end(JSON.stringify(Array.isArray(j) ? j.map(one) : one(j)));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/${KEY}`;
});
afterAll(() => void server.close());
beforeEach(() => void (reply = healthyChain()));

describe("no key and no URL in the output", () => {
  it("a provider that names the API key alone in its error does not get it printed", async () => {
    reply = (_m, _p, path) => {
      throw new Error(`the API key ${path.split("/").pop()} is not valid for this network`);
    };
    const r = await cli(["rpc", "probe"], { RPC_BSC_TESTNET: base });
    expect(r.err).toContain("is not valid for this network");
    expect(r.out + r.err).not.toContain(KEY);
  });
  it("redact knows the parts of a URL that identify it, as `site check` does", () => {
    registerSecret("https://rpc.example.org/v3/PathPart0123456789?key=short77");
    expect(redact("PathPart0123456789")).not.toContain("PathPart0123456789");
    expect(redact("https://rpc.example.org/v3/PathPart0123456789")).not.toContain("PathPart0123456789");
  });
  it("a URL given instead of the name of a variable is not repeated", async () => {
    const r = await cli(["rpc", "probe", "--env", `https://rpc.example.org/v3/${KEY}`]);
    expect(r.code).toBe(1);
    expect(r.out + r.err).not.toContain(KEY);
  });
});

describe("exit codes (0 ok, 1 usage, 2 failed, 3 the RPC cannot support the command)", () => {
  it("control: a healthy provider is suitable", async () => {
    expect((await cli(["rpc", "probe"], { RPC_BSC_TESTNET: base })).code).toBe(0);
  });
  it("`rpc probe` with a provider that does not answer: 3", async () => {
    expect((await cli(["rpc", "probe"], { RPC_BSC_TESTNET: "http://127.0.0.1:1/x" })).code).toBe(3);
  });
  it("`tape confirm` with a provider that does not answer: 3, not the code for events that differ", async () => {
    expect((await cli(["tape", "confirm"], { RPC_BSC_TESTNET: "http://127.0.0.1:1/x" })).code).toBe(3);
  });
  it("`verify` goes on without a provider that does not answer: the verdict is then INCOMPLETE or better, never a crash", async () => {
    const src = (name: string, up: boolean): Source => ({ name, openLogs: name === "builder", window: 1_000n, cache: ".cache/none", concurrency: 1, rpc: { getCode: async (_a: string, b: bigint) => { if (!up) throw new Error("fetch failed"); return b >= CHAIN.aclDeployBlock ? "0x60" : "0x"; }, getLogs: async () => { if (!up) throw new Error("fetch failed"); return [{}]; }, blockNumber: async () => { if (!up) throw new Error("fetch failed"); return 50_000n; } } }) as unknown as Source;
    const p = await connect([src("first", false), src("builder", true)], tapeOf([], 1_010, { contracts: [], tokens: {} }), [src("public", true)]).catch((e: Error) => e.message);
    expect(p).not.toBe("fetch failed");
  });
  it("`tape update --to` with something that is no block: 1, with a sentence about --to", async () => {
    const env = { RPC_BSC_TESTNET_2: base };
    for (const to of ["abc", "-5", "1.5"]) {
      const r = await cli(["tape", "update", "--to", to], env);
      expect({ to, code: r.code }).toEqual({ to, code: 1 });
    }
  });
});

describe("the README as a script", () => {
  it("`npm run heimdall -- ...`, as the README writes every command, gives JSON on stdout", async () => {
    const r = await run("npm", ["run", "heimdall", "--", "tape", "check"]);
    const silent = /npm run (--silent|-s) heimdall/.test(readFileSync("README.md", "utf8"));
    let json = true;
    try { JSON.parse(r.out); } catch { json = false; }
    expect(json || silent, r.out.slice(0, 80)).toBe(true);
  });
  it("`rpc probe` does not call a provider suitable that refuses the question which `tape update` and `--live` need", async () => {
    reply = healthyChain(false);
    const r = await cli(["rpc", "probe", "--env", "RPC_BSC_TESTNET_2"], { RPC_BSC_TESTNET_2: base });
    expect(r.code).toBe(3);
  });
  it("one good provider in the first place is used, or the message says that it belongs in RPC_BSC_TESTNET_2", async () => {
    const r = await cli(["fix", "plan", SHOWCASE, "--live"], { RPC_BSC_TESTNET: base });
    expect(r.code === 0 || r.err.includes("RPC_BSC_TESTNET_2"), r.err).toBe(true);
  });
  it("`wallets init` keeps a key that the program itself can read", () => {
    const file = join(mkdtempSync(join(tmpdir(), "env-")), ".env");
    writeFileSync(file, `HEIMDALL_TEST_KEY_AUDITWALLET = 0x${"11".repeat(32)}\n`);
    expect(initWallets(file, ["AUDITWALLET"])[0]!.created).toBe(false);
  });
});

describe("two names are not two providers", () => {
  const set = (a: string, b: string) => { process.env.RPC_BSC_TESTNET = a; process.env.RPC_BSC_TESTNET_2 = b; };
  afterAll(() => { delete process.env.RPC_BSC_TESTNET; delete process.env.RPC_BSC_TESTNET_2; });
  it("the same endpoint in both variables is one provider, and different paths on one host are too", () => {
    set("https://rpc.example.org/v1/one", "https://RPC.example.org/v1/two");
    expect(sameProvider("RPC_BSC_TESTNET", "RPC_BSC_TESTNET_2")).toBe(true);
    set("https://rpc.example.org/v1/one", "https://other.example.org/v1/two");
    expect(sameProvider("RPC_BSC_TESTNET", "RPC_BSC_TESTNET_2")).toBe(false);
    expect(sameProvider("unknown", "nobody")).toBe(false);
  });
  it("an endpoint that Heimdall also asks by its own name does not confirm itself (`fix apply`, `verify`, `disclosure check`)", () => {
    set("https://rpc.example.org/v1/one", PUBLIC_RPCS.sentio);
    const supplied = sources().find((s) => s.openLogs)!;
    const asked = [...publicSources(), ...sources()].filter((s) => !sameProvider(s.name, supplied.name)).map((s) => s.name);
    expect(asked).toEqual(["thirdweb", "RPC_BSC_TESTNET"]);
  });
});
