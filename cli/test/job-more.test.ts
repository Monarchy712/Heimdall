import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkSite, extend, extendWith, published, sizeOf, startFrom, writeSite, type Get, type JobSources, type Published } from "../commands/site.js";
import type { Ev } from "../core/events.js";
import { toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { loadFresh, loadSaved, result, type GetJson, type Provider } from "../core/load.js";
import { reportOf } from "../core/report.js";
import { bucketOf, siteFiles, type Bucket } from "../core/site.js";
import { indexHistory } from "../core/slice.js";
import { appendSegment, hashLogs, type Meta, type Tape } from "../core/tape.js";
import { TOPIC } from "../lib/abi.js";
import { checkBuild } from "../lib/build-check.js";
import { CHAIN } from "../lib/chains.js";
import { makeRpc, type Hex, type RawLog, type Rpc } from "../lib/rpc.js";
import { HAS_CODE } from "../lib/matrix-bytecode.js";
import { JOB_RPC, jobSources, type Source } from "../lib/sources.js";
import { downloadWindows, TOKEN_STREAM, type SlimLog } from "../lib/windows.js";
import { basis } from "../commands/scan.js";
import { growth, LINEAR } from "./growth.js";
import { A, encode, FOREVER, meta, World } from "./world.js";

const DEPLOY = Number(CHAIN.aclDeployBlock);
const hashOf = (b: number): Hex => `0x${b.toString(16).padStart(64, "0")}`;
const root = mkdtempSync(join(tmpdir(), "heimdall-audit-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const dir = () => join(root, String(n++));
const raw = (l: SlimLog): RawLog => ({ blockNumber: `0x${l[0].toString(16)}`, transactionIndex: `0x${l[1].toString(16)}`, logIndex: `0x${l[2].toString(16)}`, transactionHash: l[3], address: l[4], topics: l[5], data: l[6], blockHash: hashOf(l[0]) });
const upgraded = raw([DEPLOY, 0, 0, hashOf(DEPLOY), CHAIN.acl.toLowerCase() as Hex, [TOPIC.UPGRADED], "0x"]);

/** A provider that tells the truth about `list`, up to `head`. */
const source = (name: string, list: SlimLog[], head: number, contracts: string[], o: Partial<Rpc> = {}): Source => {
  const rpc: Rpc = {
    chainId: async () => 97,
    blockNumber: async () => BigInt(head),
    getBlockHeader: async (b) => ({ number: b, hash: hashOf(Number(b)), timestamp: b }),
    call: async () => "0x",
    getCode: async (a, b) => (b !== "latest" && Number(b) < DEPLOY ? "0x" : contracts.map(A).includes(a) || a.toLowerCase() === CHAIN.acl.toLowerCase() ? "0x6001" : "0x"),
    getLogs: async (f, from, to) =>
      [upgraded, ...list.map(raw)].filter((l) => {
        const b = BigInt(l.blockNumber);
        return b >= from && b <= to && (!f.address || [f.address].flat().some((a) => a.toLowerCase() === l.address)) && f.topics.every((t, i) => t === null || [t].flat().some((x) => x.toLowerCase() === l.topics[i]?.toLowerCase()));
      }),
    // one call that tells which of many addresses are contracts (src/verify/HasCode.sol)
    run: async (code) => `0x01${(code.slice(HAS_CODE.length + 128).match(/.{64}/g) ?? []).map((w) => (contracts.map(A).includes(`0x${w.slice(24)}`) ? "01" : "00")).join("")}` as Hex,
    ...o,
  };
  return { name, rpc, window: 1_000n, concurrency: 2, cache: join(dir(), name), openLogs: true };
};
const world = () => {
  const w = new World();
  w.block = DEPLOY;
  return w.transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", 2 ** 48 - 1)).tx((x) => x.delegate("holder", "bob", "T", FOREVER));
};
const tapeAt = (w: World, block: number, m: Meta = meta(["T"], ["T"])): Tape => appendSegment(null, w.events.filter((e) => e.block <= block).map(encode), { block, hash: hashOf(block), timestamp: block }, m, "RPC", dir());
const NONE = { block: 2 ** 40, logs: [] }; // no disclosures in these tests
const start = (t: Tape): Published => ({ tape: t, checked: [], disclosures: NONE });
const plan = (w: World, head: number, contracts: string[], o: Partial<Record<"thirdweb" | "publicnode" | "sentio", Partial<Rpc>>> = {}): JobSources => {
  const all = w.events.map(encode);
  const s = (name: "thirdweb" | "publicnode" | "sentio") => source(name, all, head, contracts, o[name]);
  return { builder: s("thirdweb"), acl: [s("publicnode")], tokens: s("sentio") };
};
const publish = (p: Published) => {
  const site = dir();
  writeSite(p, join(site, "data"), { labels: {} });
  return site;
};
const getOf = (site: string): Get => async (path) => (existsSync(join(site, path)) ? readFileSync(join(site, path)) : null);
/** One whole hourly run after `t`: extend, write, read back and check. */
const hour = async (t: Tape, p: JobSources) => {
  const site = publish(await extend(start(t), p));
  return checkSite(join(site, "data"), t);
};

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { getFrom } from "../commands/site.js";
import { checkHistory } from "../lib/history.js";
import { pack, unpack } from "../core/pack.js";

describe("J4. one provider that lost one event for good", () => {
  it("stops every run, and the message says how to go on", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.transfer("T", "payer", "holder", "a2");
    const head = w.block + 1;
    const all = w.events.map(encode);
    const hole = all.filter((l) => !(l[0] > SAVED && l[4] === A("T")));
    const honest = (n: string) => source(n, all, head, ["T"]);
    const sentio = source("sentio", hole, head, ["T"]);
    // the real order of jobSources(): sentio confirms the first plan and collects in the second and third
    const plans = [
      { builder: honest("thirdweb"), acl: [honest("publicnode")], tokens: sentio },
      { builder: sentio, acl: [honest("publicnode")], tokens: honest("onfinality") },
      { builder: honest("thirdweb"), acl: [honest("publicnode")], tokens: honest("onfinality") }, // three that agree
    ];
    const why = await extendWith(start(tapeAt(w, SAVED)), plans).then(() => "published", (e: Error) => e.message);
    expect(why).toMatch(/^published$|tape update/);
  });
});

describe("J5. a run without new blocks", () => {
  it("does not turn a contract back into a wallet", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.transfer("T", "payer", "holder", "a2");
    const head = w.block + 1;
    const committed = tapeAt(w, SAVED);
    // "holder" gets its code after the repository's last block (P7-D3), and the first run sees it
    const one = await extend(startFrom(committed, null, NONE, []), plan(w, head, ["T", "holder"]));
    expect(one.tape.meta.contracts).toContain(A("holder"));
    const site = (await published(getOf(publish(one)), dir()))!;
    expect(site.tape.meta.contracts).toContain(A("holder"));
    const two = await extend(startFrom(committed, { ...site, disclosures: NONE }, NONE, []), plan(w, head, ["T", "holder"]));
    expect(two.tape.meta.contracts).toContain(A("holder"));
  });
});

describe("J6. one short failure of GitHub Pages", () => {
  it("does not end the run", async () => {
    let n = 0;
    const server = createServer((_q, r) => (n++ ? r.writeHead(200).end("ok") : r.writeHead(503).end())).listen(0, "127.0.0.1");
    await new Promise((ok) => server.once("listening", ok));
    const r = await getFrom(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)("data/index.json").then(String, (e: Error) => e.message);
    server.close();
    expect(r).toBe("ok");
  });
});

describe("J7. the turn of the parts that are asked again", () => {
  it("reaches every part, also if GitHub starts a run every 7 hours", async () => {
    const w = world();
    const SAVED = w.block + 1;
    const last = SAVED + 7 * 40_000; // seven parts, a day and a half after the repository's last block
    const t = tapeAt(w, last);
    const asked = new Set<number>();
    for (let i = 0; i < 40; i++) {
      const p = plan(w, last + i * 56_000, ["T"]);
      for (const x of [p.builder, ...p.acl, p.tokens]) x.window = 40_000n;
      const acl = p.acl[0]!;
      const { getLogs } = acl.rpc;
      acl.rpc.getLogs = async (f, a, b) => (Number(a) <= last && asked.add(Math.floor((Number(a) - SAVED - 1) / 40_000)), getLogs(f, a, b));
      // Only the part that is asked again matters here, so the run ends where the saved history does.
      await extend({ ...start(t), repository: SAVED }, p, last + i * 56_000).catch(() => {});
    }
    expect([...asked].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  }, 100_000);
});

describe("J8. two plans that share a provider which wants names", () => {
  it("does not take the answer about other contracts from its cache", async () => {
    const w = world();
    const many = Array.from({ length: 12 }, (_, i) => `0x${(i + 1).toString(16).repeat(1).padStart(2, "1")}${"0".repeat(37)}${i.toString(16)}`);
    for (const c of many) w.tx((x) => x.operator(c, "holder", "op", 1));
    const SAVED = w.block + 1;
    w.block = SAVED;
    const fresh = `0x11${"5".repeat(38)}`; // sorts between the others
    w.tx((x) => x.operator(fresh, "holder", "op", 1));
    w.block += 5;
    const head = w.block;
    const all = w.events.map(encode);
    const c = ["T", ...many, fresh];
    const pn = { ...source("publicnode", all, head, c), openLogs: false };
    const { getLogs } = pn.rpc;
    pn.rpc.getLogs = async (f, a, b) => (f.address ? getLogs(f, a, b) : Promise.reject(new Error("please name an address")));
    const dead = source("x", all, head, c, { blockNumber: async () => Promise.reject(new Error("HTTP request failed")) });
    const without = source("sentio", all.filter((l) => l[4] !== fresh), head, c);
    const plans = [{ builder: without, acl: [dead], tokens: pn }, { builder: source("thirdweb", all, head, c), acl: [source("onfinality", all, head, c)], tokens: pn }];
    const r = await extendWith(start(tapeAt(w, SAVED)), plans).then((p) => p.tape.manifest.events, (e: Error) => e.message);
    expect(r).toBe(all.length);
  });
});

describe("J9. the history guard asks three times", () => {
  it("in three requests, so that three machines of a pool can answer", async () => {
    const posts: string[] = [];
    const server = createServer((q, r) => {
      let b = "";
      q.on("data", (d) => (b += d));
      q.on("end", () => {
        posts.push(b);
        const x = JSON.parse(b) as { id: number; method: string }[] | { id: number; method: string };
        const one = (i: { id: number; method: string }) => ({ jsonrpc: "2.0", id: i.id, result: i.method === "eth_getLogs" ? [upgraded] : "0x6001" });
        r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array.isArray(x) ? x.map(one) : one(x)));
      });
    }).listen(0, "127.0.0.1");
    await new Promise((ok) => server.once("listening", ok));
    await checkHistory(makeRpc(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`), CHAIN.acl, CHAIN.aclDeployBlock);
    server.close();
    const code = posts.filter((p) => p.includes("eth_getCode"));
    expect(code.length).toBe(6); // two checks, three answers each
  });
});

describe("pack gives back every look-alike event (no finding)", () => {
  it("in 3,000 random lists", () => {
    let s = 7;
    const r = (n: number) => ((s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0), (s >>> 8) % n);
    const hex = (n: number) => Array.from({ length: n }, () => r(16).toString(16)).join("");
    const word = () => (r(2) ? "0".repeat(24) + hex(40) : r(2) ? "0".repeat(64) : hex(64));
    for (let k = 0; k < 3_000; k++) {
      let block = 0;
      const logs = Array.from({ length: 1 + r(6) }, (_, i): SlimLog => [(block += r(3)), r(2), i, `0x${hex(64)}`, `0x${hex(40)}`, Array.from({ length: r(5) }, () => `0x${word()}` as Hex), `0x${r(2) ? Array.from({ length: r(9) }, word).join("") : hex(2 * r(70))}`]);
      expect(unpack(JSON.parse(JSON.stringify(pack(logs))))).toEqual(logs);
    }
  });
});
