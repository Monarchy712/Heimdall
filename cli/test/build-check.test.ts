import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { english, generateMnemonic, generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { pack } from "../core/pack.js";
import type { Hex } from "../lib/rpc.js";
import { checkBuild } from "../lib/build-check.js";

describe("no key and no private RPC URL in a published build (P4-D2)", () => {
  const key = generatePrivateKey();
  const token = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
  const env = { TREASURY_KEY: key, RPC_BSC_TESTNET: `https://node.example-provider.io/v1/${token}`, HOME: "/home/someone-with-a-long-name" };
  const run = (content: string | Buffer, name = "assets/a.js", e: Record<string, string> = env, ours: string[] = []) => {
    const dir = mkdtempSync(join(tmpdir(), "heimdall-build-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "<p>nothing here</p>");
    writeFileSync(join(dir, name), content);
    return checkBuild(dir, e, ours);
  };
  it.each([
    ["a key", key],
    ["a key without 0x, in capitals", key.slice(2).toUpperCase()],
    ["a whole RPC URL", env.RPC_BSC_TESTNET],
    ["only the token of the URL", `const t="${token}"`],
    ["only the provider's host", "fetch('//node.example-provider.io')"],
  ])("finds %s", (_what, text) => {
    const r = run(`x="${text}";`);
    expect(r.leaks).not.toEqual([]);
    expect(JSON.stringify(r)).not.toContain(token); // the report must not repeat the secret
    expect(JSON.stringify(r)).not.toContain(key.slice(2));
  });
  it("finds a key of one of our wallets without any .env", () => {
    expect(run(`k="${key.slice(2)}"`, "assets/a.js", {}, [privateKeyToAddress(key)]).leaks).toEqual([{ file: "assets/a.js", what: `the private key of ${privateKeyToAddress(key).toLowerCase()}` }]);
  });
  // Nobody told the search about these: the owner's own wallet, or an account at another service (P7-F).
  it.each([
    ["a stranger's key by its name", `PRIVATE_KEY=0x${key.slice(2)}`, "a number that is called a private key"],
    ["the same in JSON", `{"privateKey":"${key.slice(2)}"}`, "a number that is called a private key"],
    ["a recovery phrase", `phrase = "${generateMnemonic(english)}"`, "a recovery phrase"],
    ["a private key file", ["-----BEGIN EC", "PRIVATE KEY-----"].join(" "), "a private key file"],
    ["a token of GitHub", `ghp${"_"}${token}abcd`, "a token of a known service"],
    ["a URL with escaped slashes", `{"u":"https:\\/\\/bsc.other.io\\/v2\\/${token}"}`, "a URL with what looks like an API token"],
    ["a URL with percent signs", encodeURIComponent(`https://bsc.other.io/v2/${token}`), "a URL with what looks like an API token"],
    ["a URL whose login is the token", `https://${token}@bsc.other.io/`, "a URL with what looks like an API token"],
  ])("finds %s without any .env", (_what, text, what) => {
    expect(run(text, "assets/a.js", {}).leaks).toEqual([{ file: "assets/a.js", what }]);
  });
  it("the list of recovery words itself is no phrase, and neither are a transaction, a topic or ordinary text", () => {
    expect(run(`w="${english.join(" ")}"; tx="${key}"; topic: "${key}"; key: "abc"; handleKey("${key}")`, "assets/a.js", {}).leaks).toEqual([]);
    expect(run("`test test test test test test test future home engine virtual motion`", "assets/a.js", {}).leaks).toEqual([]);
    expect(run("The holder can end a permission, and the page says who may still read an amount after that.", "a.txt", {}).leaks).toEqual([]);
  });
  it("a page without the licence texts of its packages is not published (P6-C6)", () => {
    const names = ["@fhevm/sdk", "@zama-fhe/sdk", "comlink", "preact", "viem"];
    const texts = (n: string[]) => n.map((p) => `## ${p} - 1.0.0 (MIT)\n\ntext\n`).join("\n");
    expect(run(texts(names), "licenses.md")).toMatchObject({ leaks: [], licences: true });
    expect(run(texts(names.slice(1)), "licenses.md").licences).toBe(false);
    expect(run("x").licences).toBe(false); // no such file
  });
  it("the address of a contract in the link of an explorer is no token, and nothing next to it is excused", () => {
    const a = "0x1AA5AF7Cf5B5f083d06FeE35f062571f86F26b88";
    expect(run(`u="https://repo.sourcify.dev/97/${a}"; v="https://testnet.bscscan.com/address/${a.toLowerCase()}#code"`, "assets/a.js", {}).leaks).toEqual([]);
    expect(run(`u="https://bsc.other.io/${token}/${a}"`, "assets/a.js", {}).leaks).toHaveLength(1);
    expect(run(`u="https://bsc.other.io/v2/${a.slice(2)}"`, "assets/a.js", {}).leaks).toHaveLength(1);
    expect(run(`u="https://bsc.other.io/v2/0x${token}${token}"`, "assets/a.js", {}).leaks).toHaveLength(1);
  });
  it("finds any URL with a token, and looks inside compressed files", () => {
    expect(run(`u="https://bsc.other.io/v2/${token}"`, "assets/a.js", {}).leaks).toHaveLength(1);
    expect(run(gzipSync(key), "data.json.gz").leaks).toHaveLength(1);
  });
  it("finds a key inside the packed events of the published site, but does not test what the chain itself published (P6-A1)", () => {
    const ours = [privateKeyToAddress(key)];
    const word = (n: number): Hex => `0x${n.toString(16).padStart(64, "f")}`;
    const events = (w: Hex) => pack([[1, 0, 0, word(1), `0x${"1".repeat(40)}`, [word(2), w], word(3)]]);
    const site = (tape: Hex, bucket: Hex, e: Record<string, string> = {}) => {
      const dir = mkdtempSync(join(tmpdir(), "heimdall-build-"));
      for (const d of ["b", "tape"]) mkdirSync(join(dir, "data", d), { recursive: true });
      writeFileSync(join(dir, "data", "b", "abc.json.gz"), gzipSync(JSON.stringify({ block: 1, holders: {}, events: events(bucket) })));
      writeFileSync(join(dir, "data", "tape", "events-1-2.packed.json.gz"), gzipSync(JSON.stringify(events(tape))));
      return checkBuild(dir, e, ours).leaks;
    };
    const found = { file: "data/b/abc.json.gz", what: `the private key of ${ours[0]!.toLowerCase()}` };
    expect(site(word(5), key)).toEqual([found]);
    expect(site(key, key)).toEqual([]);
    expect(site(word(5), key, { TREASURY_KEY: key })).toEqual([{ ...found, what: "the value of TREASURY_KEY" }, found]);
    expect(site(word(5), word(6))).toEqual([]);
  });
  it("a keyless public endpoint in .env is no secret, but the same host with a token is", () => {
    const open = "https://bsc-testnet.rpc.sentio.xyz";
    expect(run(`u="${open}"`, "assets/a.js", { RPC_BSC_TESTNET: open }).leaks).toEqual([]);
    expect(run(`u="${open}"`, "assets/a.js", { RPC_BSC_TESTNET: `${open}/` }).leaks).toEqual([]);
    expect(run(`u="${open}/v1/${token}"`, "assets/a.js", { RPC_BSC_TESTNET: `${open}/v1/${token}` }).leaks[0]!.what).toBe("the value of RPC_BSC_TESTNET");
  });
  it("a package file name in package-lock.json is no token, but a token on the same host or behind it is (P5-B5)", () => {
    const file = "https://registry.npmjs.org/@openzeppelin/confidential-contracts/-/confidential-contracts-0.5.3-rc2abcdef0123456789.tgz";
    expect(run(`"resolved": "${file}"`, "package-lock.json", {}).leaks).toEqual([]);
    for (const bad of [`https://registry.npmjs.org/${token}`, `${file}?token=${token}`, `https://evil.io/registry.npmjs.org/a/-/${token}.tgz`]) expect(run(`"${bad}"`, "package-lock.json", {}).leaks).toHaveLength(1);
  });
  it("accepts public addresses, handles, topics and keyless RPCs", () => {
    const fine = `"https://bsc-testnet.rpc.sentio.xyz" "0x${"ab".repeat(32)}" "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36" "https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com/PUB-p1/CRS/05${"0".repeat(61)}4" /home/someone-with-a-long-name`;
    expect(run(fine).leaks).toEqual([]);
  });
});
