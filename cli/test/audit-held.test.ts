import { existsSync, readFileSync } from "node:fs";
import { encodeAbiParameters, getAddress, toFunctionSelector } from "viem";
import { describe, expect, it, vi } from "vitest";
import { endDelegation, endObserver, endOperator } from "../core/calls.js";
import { confirmEnded } from "../core/ask.js";
import { exposure } from "../core/exposure.js";
import { fixPlan } from "../core/fix.js";
import { blocksAt } from "../core/choose.js";
import type { View } from "../core/load.js";
import { reduce } from "../core/reducer.js";
import { sendFix, type Tools } from "../core/send.js";
import { sendTotal } from "../core/total.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { refuseReserved } from "../lib/live.js";
import { A, FOREVER, H, meta, World } from "./world.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";

const holder = A("holder");
const state = reduce(new World().transfer("T", "payer", "holder", "a1").tx((x) => x.delegate("holder", "bob", "T", FOREVER)).tx((x) => x.delegate("holder", "bob", "*", FOREVER)).events);
const map = exposure(state, holder, 1_800_000_000, meta(["T"]));
const plan = fixPlan(map);
const view = { phase: "current", map, plan, state, asOf: { block: 1_100, timestamp: 1_800_000_000 }, fresh: null, saved: { index: { builtFrom: ["builder"] } } } as unknown as View;
const f = plan.findings.find((x) => x.call && /every contract/.test(x.what))!;
const answer = (e: bigint) => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[[true, encodeAbiParameters([{ type: "uint64" }], [e])]]] as never);
describe("held", () => {
  it("selectors are the ones of the real contracts", () => {
    const oz = readFileSync("node_modules/@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol", "utf8");
    expect(oz).toMatch(/function setOperator\(address operator, uint48 until\)/);
    expect(endOperator({ token: A("T"), symbol: "T", operator: A("b"), layout: 1 }).data.slice(0, 10)).toBe(toFunctionSelector("setOperator(address,uint48)"));
    expect(endOperator({ token: A("T"), symbol: "T", operator: A("b"), layout: 2 }).data.slice(0, 10)).toBe(toFunctionSelector("setOperator(address,uint48,bytes32,bytes)"));
    expect(endObserver({ token: A("T"), symbol: "T", holder, observer: A("b") }).data.slice(0, 10)).toBe(toFunctionSelector("setObserver(address,address)"));
    const d = endDelegation({ delegate: A("b"), contract: WILDCARD, scope: "x" });
    expect([d.to, d.data.slice(0, 10)]).toEqual([CHAIN.acl, toFunctionSelector("revokeDelegationForUserDecryption(address,address)")]);
    // The npm package is there wherever `npm ci` ran. Foundry's `dependencies/` is not in git, so GitHub does not have it.
    const pinned = "dependencies/@fhevm-forge-0.14.1/src/_host/_internal/interfaces/IACL.sol";
    for (const file of ["node_modules/@fhevm/solidity/lib/Impl.sol", ...(existsSync(pinned) ? [pinned] : [])])
      expect(readFileSync(file, "utf8"), file).toMatch(/function revokeDelegationForUserDecryption\(address delegate, address contractAddress\) external/);
  });
  it("ending one of two delegations names the other one", () => expect(f.stillAfter.join()).toMatch(/decrypt everything you can read on T/));
  it("a confirmer that is behind is waited for; one that never arrives does not confirm", async () => {
    let head = 1_980n;
    const rpc = { blockNumber: async () => (head += 5n), getBlockHeader: async () => ({ timestamp: 1n }), call: async () => answer(head >= 1_990n ? 0n : FOREVER) } as unknown as Rpc;
    expect(await confirmEnded(f.ask[0]!, [{ name: "x", rpc }], [], 1_990)).toMatchObject({ ended: true, block: 1_990 });
    const stuck = { ...rpc, blockNumber: async () => 1_000n } as Rpc;
    expect(await confirmEnded(f.ask[0]!, [{ name: "x", rpc: stuck }], [], 1_990, 300)).toMatchObject({ ended: null });
  });
  it("given again in the next block, or a shorter expiry instead of an end: still there", async () => {
    const rpc = { blockNumber: async () => 2_000n, getBlockHeader: async () => ({ timestamp: 1_800_000_000n }), getLogs: async () => [], nonce: async () => 7, follow: async () => ({ seen: true, receipt: { ok: true, block: 1_990, from: holder, to: null, logs: [] } }), call: async () => answer(1_800_000_060n) } as unknown as Rpc;
    const t: Tools = { signer: { account: async () => getAddress(holder), chainId: async () => 97, send: async (x) => (expect(x.from).toBe(holder), `0x${"1".repeat(64)}` as Hex) }, read: [{ name: "a", rpc }], confirm: [{ name: "b", rpc }], keep: () => {}, problem: () => ({ code: null, text: "" }) };
    expect((await sendFix(view, f, t, () => {})).step).toBe("still there");
  });
  it("101 payments and 1 payment are never sent", async () => {
    for (const n of [1, 101]) await expect(sendTotal({} as never, holder, Array.from({ length: n }, (_, i) => H(`${i}`)), {} as Tools, () => {})).rejects.toThrow(/2 to 100/);
  });
  it("a UTC day that ends inside a second with three blocks takes all blocks before it and none after", async () => {
    const at = [10, 20, 20, 20, 30].map((x) => x);
    expect((await blocksAt([20n], async (b) => at[b]!, 0, 4)).get(20n)).toBe(1);
  });
  it("chain id as decimal text, number or hex with zeros", () => expect(["97", 97, "0x61", "0x0061"].map(Number)).toEqual([97, 97, 97, 97]));
  it("the reserved wallets are refused in any spelling", () => {
    const s = JSON.parse(readFileSync("data/seed.json", "utf8")) as Record<string, { address: string; reserved?: string }>;
    for (const x of [s.SHOWCASE!, ...Object.values(s).filter((y) => y.reserved)]) for (const a of [x.address, x.address.toLowerCase()]) expect(() => refuseReserved(a)).toThrow(/refusing to send/);
  });
  it("the command line refuses another chain before it signs", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (_u: unknown, i: RequestInit) => {
      const q = [JSON.parse(String(i.body))].flat();
      asked.push(...q.map((x) => x.method));
      return new Response(JSON.stringify(q.length === 1 && !String(i.body).startsWith("[") ? { jsonrpc: "2.0", id: q[0].id, result: "0x38" } : q.map((x) => ({ jsonrpc: "2.0", id: x.id, result: "0x38" }))), { headers: { "content-type": "application/json" } });
    });
    vi.stubEnv("RPC_BSC_TESTNET", "http://rpc.invalid");
    vi.stubEnv("HEIMDALL_TEST_KEY_AUDIT", `0x${"0".repeat(63)}1`); // the well-known key 1, an example and nobody's
    const { broadcast } = await import("../lib/live.js");
    await expect(broadcast("AUDIT", A("T"), "0x")).rejects.toThrow(/chain 56 is not 97/);
    expect(asked).toEqual(["eth_chainId"]);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
