import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, stringToHex, keccak256 } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DISCLOSURE_ABI, REGISTRY_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { node, raw } from "./mocksite.js";
import { A, encode, H, meta, tapeOf, World } from "./world.js";

/** `disclosure create` and `check` with an invented chain, made like audit-create.test.ts. */
const it_ = vi.hoisted(() => ({ tape: null as any, source: null as any, second: null as any, more: [] as any[], sent: [] as { to: string; data: string }[] }));
vi.mock("../core/tape.js", async (real) => ({ ...(await real<object>()), readTape: () => it_.tape }));
vi.mock("../commands/tape.js", () => ({ eventsSince: async (t: any) => ({ block: t.manifest.pinned.block, hash: t.manifest.pinned.hash, timestamp: t.manifest.pinned.timestamp, logs: it_.more, meta: t.meta }) }));
vi.mock("../lib/sources.js", () => ({ sameProvider: (a: string, b: string) => a === b, checkSources: async (x: unknown) => x, healthy: () => it_.source, jobSources: () => [{ acl: [it_.second], builder: it_.second, tokens: it_.second }] }));
vi.mock("../lib/live.js", () => ({
  addressOf: () => A("holder"),
  allowed: async () => true,
  settled: async () => 0,
  readAll: async (_as: string, amounts: Hex[]) => amounts.map((_, i) => BigInt(i + 5)),
  pub: () => ({ readContract: async () => [A("holder"), 3n, true, false, A("auditor"), A("T"), H("total")] }),
  send: async (_as: string, to: string, data: string) => (it_.sent.push({ to, data }), { transactionHash: H("tx"), gasUsed: 1n, blockNumber: 2_000n, logs: [closed(7n)] }),
}));
vi.mock("../commands/site.js", async (real) => ({ ...(await real<object>()), savedDisclosures: () => ({ block: 1_000, logs: [] }) }));
// The invented chain is only 1,100 blocks long, and the real contract is younger.
vi.mock("../lib/deployments.js", async (real) => {
  const { deployments } = await real<typeof import("../lib/deployments.js")>();
  return { deployments: () => Object.fromEntries(Object.entries(deployments()).map(([k, d]) => [k, { ...d, block: 1, codeHash: keccak256("0x6001") }])) };
});
const SD = CHAIN.disclosureContracts[1] as Hex;
const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
const topics = (eventName: "Opened" | "Added" | "Closed", id: bigint) => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id, holder: A("holder"), auditor: A("auditor") } } as never) as Hex[];
const closed = (id: bigint) => ({ address: SD, topics: topics("Closed", id), data: t(["bytes32", "uint256"], [H("total"), 3n]) });
const { check, create } = await import("../commands/disclosure.js");
// Any code will do, if its hash is the known one: Foundry's output is not in a fresh clone.
const CODE = "0x6001";
(CHAIN.disclosureCode as Record<string, string>)[SD] = keccak256(CODE);
/** what Multicall3 returns for Zama's list, if a node says that these are the tokens in it */
const listOf = (tokens: string[]) => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[[true, encodeFunctionResult({ abi: REGISTRY_ABI, functionName: "getTokenConfidentialTokenPairs", result: tokens.map((x) => ({ tokenAddress: getAddress(A("USD")), confidentialTokenAddress: getAddress(A(x)), isValid: true })) } as never)]]] as never);

function chain(w: World, more: SlimLog[], listed: { source: string[]; second: string[] } = { source: ["T"], second: ["T"] }) {
  const wrap = (name: string, tokens: string[]) => {
    const n = node(name, w, 1_100);
    const { getLogs, call } = n.rpc;
    n.rpc.getLogs = async (f, a, b) => [...(await getLogs(f, a, b)), ...more.filter((l) => [f.address].flat().some((y) => y?.toLowerCase() === l[4]) && [f.topics[0]].flat().includes(l[5][0]!) && (!f.topics[1] || f.topics[1] === l[5][1])).map(raw)];
    n.rpc.getCode = async (a) => (a.toLowerCase() === SD ? CODE : "0x");
    n.rpc.call = async (to, data, b) => (data.toLowerCase().includes(CHAIN.registry.slice(2).toLowerCase()) ? listOf(tokens) : call(to, data, b));
    return { ...n, window: 1_000_000_000n, concurrency: 2, openLogs: true, cache: "" };
  };
  it_.tape = tapeOf(w.events.map(encode), 1_100, meta(["T", "U"], ["T", "U"]));
  it_.source = wrap("RPC", listed.source);
  it_.second = wrap("second", listed.second);
}
const at = (n: number, x: Hex[], data: Hex): SlimLog => [1_050, 0, n, H("made"), SD, x, data];
const opened = (token: string, to = 1_003n) => at(0, topics("Opened", 7n), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A(token), 0, 1_001n, to, stringToHex("Q4", { size: 32 })]));
const pay = (token: string, ...ps: string[]) => ps.reduce((w, p) => w.transfer(token, "payer", "holder", p), new World());
beforeEach(() => void ((it_.sent.length = 0), (it_.more = [])));

describe("disclosure create and check (P7-F)", () => {
  const inU = [opened("U"), at(1, topics("Added", 7n), t(["bytes32[]"], [["p1", "p2", "p3"].map(H)])), at(2, topics("Closed", 7n), t(["bytes32", "uint256"], [H("total"), 3n]))];
  it("control: a token outside Zama's list is named", async () => {
    chain(pay("U", "p1", "p2", "p3"), inU);
    expect(await check("7", [])).toMatchObject({ result: "COMPLETE", token: { listed: false } });
  });
  it("one provider alone cannot say that a look-alike token is in Zama's list (the page asks two, ADR-023)", async () => {
    chain(pay("U", "p1", "p2", "p3"), inU, { source: ["T", "U"], second: ["T"] });
    const r = await check("7", []);
    expect(r.conclusion).not.toMatch(/^COMPLETE: /);
    expect(r.token).not.toBeNull();
  });
  it("--resume says how many payments the total holds, not how many were still to add", async () => {
    chain(pay("T", "p1", "p2", "p3"), [opened("T"), at(1, topics("Added", 7n), t(["bytes32[]"], [["p1", "p2"].map(H)]))]);
    const r = await create({ as: "HOLDER", auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_003, label: "Q4", resume: "7" }, []);
    // cli/index.ts prints: "the auditor can read the total of ${r.amounts} payments, and none of them"
    expect(r.amounts).toBe(3);
  });
  const left = [opened("T"), at(1, topics("Added", 7n), t(["bytes32[]"], [["p1", "p3"].map(H)])), at(2, topics("Closed", 7n), t(["bytes32", "uint256"], [H("total"), 2n]))];
  it("control: p2 was left out of the total", async () => {
    chain(pay("T", "p1", "p2", "p3"), left);
    expect(await check("7", [])).toMatchObject({ result: "NOT COMPLETE", missing: [{ amount: H("p2") }] });
  });
  it("check: an access that one provider invents after the saved history does not make that total COMPLETE", async () => {
    chain(pay("T", "p1", "p2", "p3"), left);
    const lie = new World();
    lie.block = 1_098;
    it_.more = lie.tx((x) => x.allow("holder", "auditor", "p2")).events.map(encode);
    const r = await check("7", []);
    expect(r.result).not.toBe("COMPLETE");
  });
  it("--resume does not close a total that already holds an amount from outside the period", async () => {
    // p4 is a payment of block 1004, after the period. It was added by a direct call.
    chain(pay("T", "p1", "p2", "p3", "p4"), [opened("T"), at(1, topics("Added", 7n), t(["bytes32[]"], [["p1", "p4"].map(H)]))]);
    await create({ as: "HOLDER", auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_003, label: "Q4", resume: "7" }, []).catch(() => null);
    expect(it_.sent).toEqual([]);
  });
});
