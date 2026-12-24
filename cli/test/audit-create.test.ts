import { encodeAbiParameters, encodeEventTopics, stringToHex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAID_ON } from "../core/choose.js";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { node, raw } from "./mocksite.js";
import { A, encode, H, meta, tapeOf, World } from "./world.js";

/** `disclosure create` with an invented chain and a wallet that only writes down what it is asked to send. */
const it_ = vi.hoisted(() => ({ tape: null as any, source: null as any, second: null as any, sent: [] as { to: string; data: string }[], read: (() => {}) as () => unknown }));
vi.mock("../core/tape.js", async (real) => ({ ...(await real<object>()), readTape: () => it_.tape }));
vi.mock("../commands/tape.js", () => ({ eventsSince: async (t: any) => ({ block: t.manifest.pinned.block, hash: t.manifest.pinned.hash, timestamp: t.manifest.pinned.timestamp, logs: [], meta: t.meta }) }));
vi.mock("../lib/sources.js", () => ({ sameProvider: (a: string, b: string) => a === b, checkSources: async (x: unknown) => x, healthy: () => it_.source, jobSources: () => [{ acl: [it_.second], builder: it_.second, tokens: it_.second }] }));
vi.mock("../lib/live.js", () => ({
  addressOf: () => A("holder"),
  allowed: async () => true,
  settled: async () => 0,
  readAll: async (_as: string, amounts: Hex[]) => (it_.read(), amounts).map((_, i) => BigInt(i + 5)),
  pub: () => ({ readContract: async () => [A("holder"), 3n, true, false, A("auditor"), A("T"), H("total")] }),
  send: async (_as: string, to: string, data: string) => (it_.sent.push({ to, data }), { transactionHash: H("tx"), gasUsed: 1n, blockNumber: 2_000n, logs: [closed(7n)] }),
}));
vi.mock("../commands/site.js", async (real) => ({ ...(await real<object>()), savedDisclosures: () => ({ block: 1_000, logs: [] }) }));
const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
const topics = (eventName: "Opened" | "Added" | "Closed", id: bigint) => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id, holder: A("holder"), auditor: A("auditor") } } as never) as Hex[];
const closed = (id: bigint) => ({ address: CHAIN.disclosureContracts[1], topics: topics("Closed", id), data: t(["bytes32", "uint256"], [H("total"), 3n]) });
const { create } = await import("../commands/disclosure.js");
const options = { as: "HOLDER", auditor: A("auditor"), token: A("T"), direction: "in" as const, from: 1_001, to: 1_003, label: "Q4" };

function chain(w: World, more: SlimLog[] = [], truth = w) {
  const wrap = (name: string, x: World) => {
    const n = node(name, x, 1_100);
    const getLogs = n.rpc.getLogs;
    n.rpc.getLogs = async (f, a, b) => [...(await getLogs(f, a, b)), ...more.filter((l) => [f.address].flat().some((y) => y?.toLowerCase() === l[4]) && [f.topics[0]].flat().includes(l[5][0]!) && (!f.topics[1] || f.topics[1] === l[5][1])).map(raw)];
    return { ...n, window: 1_000_000_000n, concurrency: 2, openLogs: true, cache: "" };
  };
  it_.tape = tapeOf(w.events.map(encode), 1_100, meta(["T"]));
  it_.source = wrap("RPC", w);
  it_.second = wrap("second", truth);
}
const three = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "payer", "holder", "p2").transfer("T", "payer", "holder", "p3");
beforeEach(() => void (it_.sent.length = 0));

describe("AUDIT: disclosure create", () => {
  it("control: a normal total is sent", async () => {
    chain(three());
    await create(options, []);
    expect(it_.sent).toHaveLength(1);
  });
  it("does not disclose payments that are already in an earlier total for the same auditor (version 1 of the contract)", async () => {
    // The auditor has p1 + p2 from version 1. The new contract does not know that. p1 + p2 + p3 minus it is p3.
    const at = (n: number, x: Hex[], data: Hex): SlimLog => [1_050, 0, n, H("v1"), CHAIN.disclosureContracts[0], x, data];
    chain(three(), [
      at(0, topics("Opened", 1n), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A("T"), 0, 1_001n, 1_002n, stringToHex("Q3", { size: 32 })])),
      at(1, topics("Added", 1n), t(["bytes32[]"], [[H("p1"), H("p2")]])),
      at(2, topics("Closed", 1n), t(["bytes32", "uint256"], [H("total 1"), 2n])),
    ]);
    await expect(create(options, [])).rejects.toThrow(/earlier total/);
    expect(it_.sent).toHaveLength(0);
  });
  describe("says, before any signature, that money could be in two totals (ADR-019, C1-3)", () => {
    const at = (n: number, x: Hex[], data: Hex, c = 1): SlimLog => [1_050, 0, n, H("before"), CHAIN.disclosureContracts[c]!, x, data];
    /** another total: other amounts, another token, and money that went out */
    const total = (o: { holder?: string; auditor?: string; end?: "Closed" | "Cancelled"; contract?: number } = {}): SlimLog[] => {
      const x = (eventName: "Opened" | "Added" | "Closed" | "Cancelled") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id: 9n, holder: A(o.holder ?? "holder"), auditor: A(o.auditor ?? "auditor") } } as never) as Hex[];
      return [
        at(0, x("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A("U"), 1, 900n, 950n, stringToHex("Q3", { size: 32 })]), o.contract),
        at(1, x("Added"), t(["bytes32[]"], [[H("x1"), H("x2")]]), o.contract),
        ...(o.end ? [at(2, x(o.end), o.end === "Closed" ? t(["bytes32", "uint256"], [H("total 9"), 2n]) : "0x", o.contract)] : []),
      ];
    };
    let said: string[] = [];
    beforeEach(() => {
      said = [];
      vi.spyOn(process.stderr, "write").mockImplementation((x) => (said.push(String(x)), true));
    });
    afterEach(() => void vi.restoreAllMocks());
    const run = async (more: SlimLog[]) => {
      chain(three(), more);
      it_.read = () => said.push("the wallet reads the amounts");
      await create(options, []);
      expect(it_.sent).toHaveLength(1); // information, not a refusal
      return said.findIndex((x) => x.includes(JSON.stringify(PAID_ON)));
    };
    it("the sentence is the agreed one", () => expect(PAID_ON).toBe("This auditor already has a total from you. If the same money is in both, for example received and then paid on, the auditor can compare the totals and may learn a single payment. Heimdall cannot check this."));
    it.each([["version 2", 1], ["version 1", 0]])("after a finished total of %s of the contract, whatever its token and direction", async (_, contract) => {
      const n = await run(total({ end: "Closed", contract }));
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(said.indexOf("the wallet reads the amounts"));
    });
    it.each([
      ["there is no earlier total", []],
      ["it was cancelled", total({ end: "Cancelled" })],
      ["it was never finished", total()],
      ["another auditor has it", total({ end: "Closed", auditor: "other" })],
      ["another holder gave it", total({ end: "Closed", holder: "payer" })],
    ])("says nothing if %s", async (_, more) => expect(await run(more)).toBe(-1));
  });
  it("--allow-known-payments lets known payments through, and not a total that is wrong", async () => {
    // The auditor is a former delegate, which the contract cannot see. p1 was paid twice (the same encrypted amount).
    const w = three().tx((x) => x.delegate("holder", "auditor", "T", 2n ** 64n - 1n)).tx((x) => x.delegate("holder", "auditor", "T", 0n)).tx((x) => x.transferEvent("T", "payer", "holder", "p1"));
    chain(w);
    await expect(create({ ...options, to: 1_100, allowKnownPayments: true }, [])).rejects.toThrow(/paid more than once/);
    expect(it_.sent).toHaveLength(0);
  });
  it("does not go on without a word if only the other side made the auditor its delegate for our contract", async () => {
    const w = three().tx((x) => x.delegate("payer", "auditor", CHAIN.disclosureContracts[1], 2n ** 64n - 1n));
    chain(w);
    await expect(create({ ...options, to: 1_003 }, [])).rejects.toThrow(/as soon as this contract may use/);
    expect(it_.sent).toHaveLength(0);
    await create({ ...options, allowKnownPayments: true }, []);
    expect(it_.sent).toHaveLength(1);
  });
  it("asks a second provider whether a payment is missing before it makes a permanent total, like the page", async () => {
    const part = three();
    part.events = part.events.filter((e) => e.block !== 1_002);
    chain(part, [], three());
    await expect(create(options, [])).rejects.toThrow(/disagree about the payments/);
    expect(it_.sent).toHaveLength(0);
  });
});
