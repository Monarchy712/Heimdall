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

import { mkLog, mockChain } from "./mockchain.js";
import { readWindows, windowsOf, ACL_STREAM } from "../lib/windows.js";

/** What no test noticed when the code was changed on purpose (mutations). These pass today. */
describe("rules without a test", () => {
  const D = CHAIN.aclDeployBlock;
  it("windows cover every block once, and a missing one is an error", async () => {
    for (const [from, to, size] of [[D, D + 25n, 10n], [D + 7n, D + 41n, 10n], [D + 9n, D + 10n, 10n], [D + 3n, D + 3n, 10n]] as const) {
      const seen = windowsOf(from, to, size).flatMap(([a, b]) => Array.from({ length: Number(b - a) + 1 }, (_, i) => a + BigInt(i)));
      expect(seen).toEqual(Array.from({ length: Number(to - from) + 1 }, (_, i) => from + BigInt(i)));
    }
    const d = dir();
    const rpc = mockChain([mkLog(D + 5n)], { head: D + 99n });
    await downloadWindows(rpc, ACL_STREAM, D, D + 19n, { dir: d, window: 10n, guard: false });
    expect([...readWindows(d, "acl", D, D + 19n, 10n)]).toHaveLength(1);
    expect(() => [...readWindows(d, "acl", D, D + 29n, 10n)]).toThrow(/scan gap/);
  });
  it("a scan counts only if the history guard passes before and after it (ADR-003)", async () => {
    const logs = [mkLog(D, [TOPIC.UPGRADED])];
    const good = () => mockChain(logs, { deployBlock: D, head: D + 99n });
    const scan = (rpc: Rpc) => downloadWindows(rpc, ACL_STREAM, D + 20n, D + 29n, { dir: dir(), window: 10n });
    await expect(scan(good())).resolves.toMatchObject({ windows: 1 });
    await expect(scan(mockChain(logs, { deployBlock: D, head: D + 99n, prunedBelow: D + 10n, pruneMode: "silent" }))).rejects.toThrow(/does not hold chain history/);
    // it has no history at first, and gets it back during the scan
    const late = good();
    const all = late.getLogs;
    let back = false;
    late.getLogs = async (f, a, b) => (f.topics.length ? (back ? all(f, a, b) : []) : ((back = true), []));
    await expect(scan(late)).rejects.toThrow(/does not hold chain history/);
    // it loses its history during the scan
    const rpc = good();
    const { getLogs } = rpc;
    let gone = false;
    rpc.getLogs = async (f, a, b) => {
      if (f.topics.length) return gone ? [] : getLogs(f, a, b);
      gone = true;
      return [];
    };
    await expect(scan(rpc)).rejects.toThrow(/does not hold chain history/);
  });
  it("nobody confirms the token events that it supplied itself", async () => {
    const w = world();
    const p = plan(w, w.block + 5, ["T"]);
    await expect(extend(start(tapeAt(w, w.block + 1)), { ...p, tokens: p.builder })).rejects.toThrow(/cannot confirm its own events/);
  });
  it("the part that is asked again is compared for the access list as well, and not only for tokens", async () => {
    const w = world();
    const SAVED = w.block + 1;
    w.block = SAVED;
    w.tx((x) => x.allow("T", "auditor", "a1"));
    const head = w.block + 1;
    const honest = tapeAt(w, head);
    const logs = honest.logs.filter((l) => l[0] <= SAVED);
    const bad: Tape = { ...honest, logs, manifest: { ...honest.manifest, events: logs.length, sha256: hashLogs(logs) } };
    await expect(extend({ ...start(bad), repository: SAVED }, plan(w, head + 1, ["T"]))).rejects.toThrow(/published history differs from the chain/);
  });
  it("two ranges that different providers confirmed stay two, and so do two with a gap", async () => {
    const w = world();
    const SAVED = w.block + 1;
    const t = tapeAt(w, SAVED);
    const p = plan(w, SAVED + 5, ["T"]);
    const with_ = (c: Partial<Published["checked"][number]>) => extend({ ...start(t), checked: [{ from: DEPLOY, to: SAVED, events: 1, acl: "publicnode", tokens: "sentio", ...c }] }, p).then((r) => r.checked.length);
    expect(await with_({})).toBe(1);
    expect(await with_({ tokens: "publicnode" })).toBe(2);
    expect(await with_({ to: SAVED - 1 })).toBe(2);
  });
  it("a site whose files are from two histories is refused", async () => {
    const w = world();
    const SAVED = w.block + 1;
    const [a, b] = [publish(start(tapeAt(w, SAVED))), publish(start(tapeAt(w, SAVED + 1)))];
    const { copyFileSync } = await import("node:fs");
    copyFileSync(join(b, "data", "index.json"), join(a, "data", "index.json"));
    expect(() => checkSite(join(a, "data"), null)).toThrow(/not from the same history/);
  });
  it("a written site that lost an event of the published one is refused", () => {
    const w = world();
    const SAVED = w.block + 1;
    const t = tapeAt(w, SAVED);
    const logs = t.logs.slice(0, -1);
    const less: Tape = { ...t, logs, manifest: { ...t.manifest, events: logs.length, sha256: hashLogs(logs) } };
    expect(() => checkSite(join(publish(start(less)), "data"), t)).toThrow(/Events never disappear/);
  });
  it("a disclosure in the first block after the saved list is not lost", async () => {
    const w = world();
    const SAVED = w.block + 1;
    const c = CHAIN.disclosureContracts[0]!.toLowerCase() as Hex;
    const event: SlimLog = [SAVED + 1, 0, 0, hashOf(SAVED + 1), c, [TOPIC.CANCELLED], "0x"];
    const p = plan(w, SAVED + 3, ["T"]);
    for (const s of [p.builder, ...p.acl, p.tokens]) {
      const { getLogs } = s.rpc;
      s.rpc.getLogs = async (f, a, b) => [...(await getLogs(f, a, b)), ...(BigInt(event[0]) >= a && BigInt(event[0]) <= b && [f.address ?? []].flat().map((x) => x.toLowerCase()).includes(c) ? [raw(event)] : [])];
    }
    expect((await extend({ ...start(tapeAt(w, SAVED)), disclosures: { block: SAVED, logs: [] } }, p)).disclosures.logs).toEqual([event]);
  });
});
