import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionResult, getAddress, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import type { Scope } from "../core/calls.js";
import { usedFor, disclosuresIn } from "../core/choose.js";
import { low } from "../core/events.js";
import { checkTotal, DISCLOSE_WITH, findTotal, knownContract, loadDisclosures, sendTotal, whyRefused, type TotalStep } from "../core/total.js";
import type { View } from "../core/load.js";
import { reduce } from "../core/reducer.js";
import type { Pending, Tools } from "../core/send.js";
import { ACL_ABI, DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import type { Followed, Hex, RawLog, Rpc } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { failing, node, raw, timeOf } from "./mocksite.js";
import { A, H, meta, World } from "./world.js";

const SD = low(DISCLOSE_WITH);
const holder = A("holder");
const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
/** The events of one disclosure, as the contract emits them. */
export function disclosureLogs(o: { id?: bigint; block: number; amounts: Hex[]; from: number; to: number; auditor?: Hex; contract?: Hex; cancelled?: boolean }): SlimLog[] {
  const id = o.id ?? 7n;
  const topics = (eventName: "Opened" | "Added" | "Closed" | "Cancelled") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id, holder, auditor: o.auditor ?? A("auditor") } } as never) as Hex[];
  const at = (n: number, x: Hex[], data: Hex): SlimLog => [o.block, 0, n, `0x${o.block.toString(16).padStart(64, "0")}`, o.contract ?? SD, x, data];
  return [
    at(50, topics("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A("T"), 0, BigInt(o.from), BigInt(o.to), stringToHex("Q4", { size: 32 })])),
    at(51, topics("Added"), t(["bytes32[]"], [o.amounts])),
    o.cancelled ? at(52, topics("Cancelled"), "0x") : at(52, topics("Closed"), t(["bytes32", "uint256"], [H("total"), BigInt(o.amounts.length)])),
  ];
}
const world = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p3");
const three = ["p1", "p2", "p3"].map(H);

describe("finding a total from a link (P5-E4)", () => {
  it("accepts only this project's contracts, and their code hashes are the deployed ones", () => {
    const ours = Object.entries(deployments()).filter(([k]) => k.startsWith("ScopedDisclosure")).map(([, d]) => [low(d.address), d.codeHash]);
    expect(Object.fromEntries(ours)).toEqual(CHAIN.disclosureCode);
    expect(Object.keys(CHAIN.disclosureCode).sort()).toEqual(CHAIN.disclosureContracts.map(low).sort());
    expect(knownContract(getAddress(SD))).toBe(SD);
    expect(knownContract(A("fake"))).toBeNull();
    expect(knownContract("javascript:alert(1)")).toBeNull();
  });

  const saved = { block: 1_004, logs: disclosureLogs({ block: 1_004, amounts: three, from: 1_001, to: 1_003 }) };
  const get = async () => saved;
  const provider = (logs: SlimLog[], head = 1_020) => ({ ...node("p", new World(), head), rpc: { ...node("p", new World(), head).rpc, getLogs: async (_f: unknown, a: bigint, b: bigint) => logs.map(raw).filter((l: RawLog) => BigInt(l.blockNumber) >= a && BigInt(l.blockNumber) <= b) } as Rpc });
  it("adds new totals to the saved ones, falls back, and says when newer ones may be missing", async () => {
    const later = disclosureLogs({ id: 8n, block: 1_010, amounts: three, from: 1_001, to: 1_003, auditor: A("other") });
    const all = await loadDisclosures(get, [failing("down"), provider(later)]);
    expect(all).toMatchObject({ block: 1_020, current: true });
    expect(disclosuresIn(all.logs).map((d) => d.id)).toEqual(["7", "8"]);
    expect(findTotal(all, getAddress(SD), "8")).toMatchObject({ auditor: A("other"), total: H("total") });
    for (const [c, id] of [[SD, "9"], [SD, "0x7"], [SD, "7 "], [A("fake"), "7"]] as const) expect(findTotal(all, c, id)).toBeNull();
    expect(await loadDisclosures(get, [failing("down")])).toMatchObject({ block: 1_004, current: false });
    await expect(loadDisclosures(async () => null, [])).rejects.toThrow(/could not be loaded/);
  });
  it("knows what an auditor already got, but not from a cancelled one", () => {
    const logs = [...saved.logs, ...disclosureLogs({ id: 8n, block: 1_006, amounts: [H("p4"), H("p5")], from: 1_001, to: 1_003, cancelled: true })];
    expect([...usedFor(disclosuresIn(logs), holder, A("auditor")).keys()]).toEqual(three);
    expect(usedFor(disclosuresIn(logs), holder, A("other")).size).toBe(0);
  });

  const view = (over: Partial<View> = {}) => ({ phase: "current", state: reduce(world().events), meta: meta(["T"]), asOf: { block: 1_020, timestamp: timeOf(1_020) }, fresh: { by: "events" }, saved: { index: { builtFrom: ["builder"] } }, ...over }) as unknown as View;
  const says = (name: string, o: { code?: Hex; total?: Hex } = {}) => ({
    ...node(name, new World(), 1_020),
    rpc: { ...node(name, new World(), 1_020).rpc, getCode: async () => o.code ?? "0x6001", call: async () => t2([true, encodeFunctionResult({ abi: DISCLOSURE_ABI, functionName: "disclosures", result: [getAddress(holder), 3n, true, false, getAddress(A("auditor")), getAddress(A("T")), o.total ?? H("total")] } as never)]) } as Rpc,
  });
  const t2 = (r: [boolean, Hex]) => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[r]] as never);
  const d = disclosuresIn(saved.logs)[0]!;
  it("is complete, and asks the contract itself through somebody who supplied nothing", async () => {
    const r = (await checkTotal(d, view(), [says("builder"), says("events"), says("third")]))!;
    expect(r).toMatchObject({ result: "COMPLETE", payments: 3, missing: [], contract: { by: "third", same: true, genuine: false } });
    expect((await checkTotal(d, view(), [says("third", { total: H("another") })]))!.contract).toMatchObject({ same: false });
    expect((await checkTotal(d, view(), [failing("down")]))!.contract).toBeNull();
  });
  it("names a missing payment", async () => {
    const r = await checkTotal({ ...d, amounts: three.slice(0, 2) }, view(), [says("third")]);
    expect(r).toMatchObject({ result: "NOT COMPLETE", missing: [{ amount: H("p3") }] });
  });
  it("gives no verdict if the token knows a newer balance than the history: a payment is missing", async () => {
    const check = (same: boolean) => ({ balances: [{ token: A("T"), symbol: "T", same }, { token: A("U"), symbol: "U", same: false }] }) as View["check"];
    expect(await checkTotal(d, view({ check: check(false) }), [says("third")])).toBeNull();
    expect((await checkTotal(d, view({ check: check(true) }), [says("third")]))!.result).toBe("COMPLETE");
  });
  it("says nothing about a period that this history does not cover yet", async () => {
    expect(await checkTotal(d, view({ phase: "stale", asOf: { block: 1_002, timestamp: timeOf(1_002) } }), [says("third")])).toBeNull();
  });
});

describe("making a total from a wallet (P5-E3)", () => {
  const scope: Scope = { auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_003, label: "Q4" };
  function setup(o: { allowed?: number; simulate?: Hex | null; reject?: number; lag?: boolean } = {}) {
    let clock = 1_000_000;
    const sent: Hex[] = [];
    const kept: (Pending | null)[] = [];
    const steps: TotalStep[] = [];
    const mined = new Map<Hex, Followed>();
    const rpc = {
      blockNumber: async () => 2_000n,
      getBlockHeader: async () => ({ timestamp: 1_800_000_500n }),
      // `lag`: this node still gives the number from before the first transaction
      nonce: async () => (o.lag ? (clock < 1_012_000 ? 7 : clock < 1_030_000 ? 8 : 9) : 7 + mined.size),
      simulate: async () => (o.simulate === undefined ? null : o.simulate),
      follow: async (h: Hex) => (o.lag && sent.indexOf(h) === 1 && clock < 1_030_000 ? { seen: false, receipt: null } : mined.get(h)!),
      call: async (_to: Hex, data: Hex) => {
        void data;
        return encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [three.map((_, i) => [true, encodeFunctionResult({ abi: ACL_ABI, functionName: "persistAllowed", result: i < (o.allowed ?? 0) } as never)])] as never);
      },
    } as unknown as Rpc;
    const tools: Tools = {
      signer: {
        account: async () => getAddress(holder),
        chainId: async () => 97,
        send: async (x) => {
          if (o.reject === sent.length + 1) throw Object.assign(new Error("no"), { code: 4001 });
          const hash: Hex = `0x${String(sent.length + 1).padStart(64, "0")}`;
          sent.push(hash);
          const logs = x.to === DISCLOSE_WITH ? disclosureLogs({ block: 1_990, amounts: three, from: 1_001, to: 1_003 }).map(raw) : [];
          mined.set(hash, { seen: true, receipt: { ok: true, block: 1_990, from: holder, to: x.to, logs } });
          return hash;
        },
      },
      read: [{ name: "a", rpc }],
      confirm: [],
      keep: (p) => kept.push(p),
      problem: (e) => ({ code: (e as { code: number }).code, text: "You rejected the request in your wallet. Nothing was sent." }),
      used: new Map(),
      now: () => clock,
      sleep: async (ms) => void (clock += ms),
    };
    return { tools, sent, kept, steps, on: (s: TotalStep) => steps.push(s) };
  }

  it("two confirmations, and then the link's number", async () => {
    const x = setup();
    expect(await sendTotal(scope, holder, three, x.tools, x.on)).toMatchObject({ part: "done", id: "7", contract: SD, block: 1_990 });
    expect(x.sent).toHaveLength(2);
    expect(new Set(x.steps.map((s) => s.part))).toEqual(new Set([1, 2, "done"]));
    expect(x.kept[0]).toMatchObject({ total: scope, finding: null });
    expect(x.kept.at(-1)).toBeNull();
  });
  it("only one confirmation if the contract may use the payments already", async () => {
    const x = setup({ allowed: 3 });
    expect((await sendTotal(scope, holder, three, x.tools, x.on)).part).toBe("done");
    expect(x.sent).toHaveLength(1);
    expect(x.steps[0]).toMatchObject({ part: 1, of: 1 });
  });
  it("rejected at the second confirmation: says so, and nothing more is sent", async () => {
    const x = setup({ reject: 2 });
    expect(await sendTotal(scope, holder, three, x.tools, x.on)).toMatchObject({ part: 2, of: 2, step: { step: "rejected" } });
    expect(x.sent).toHaveLength(1);
  });
  it("tries the call first: what the contract would refuse is never sent", async () => {
    const x = setup({ allowed: 3, simulate: encodeErrorResult({ abi: DISCLOSURE_ABI, errorName: "AmountUsedBefore", args: [H("p1"), 3n] }) });
    expect(await sendTotal(scope, holder, three, x.tools, x.on)).toMatchObject({ step: { step: "refused", why: expect.stringMatching(/already in an earlier total for this auditor \(AmountUsedBefore\)/) } });
    expect(x.sent).toHaveLength(0);
    expect(whyRefused("0x")).toMatch(/no reason/);
  });
  it("a node that lags behind the first transaction does not make the second one look replaced", async () => {
    const x = setup({ lag: true });
    expect((await sendTotal(scope, holder, three, x.tools, x.on)).part).toBe("done");
  });
  it("never sends for the demo treasury", async () => {
    const x = setup();
    expect(await sendTotal(scope, "0xb00c0f7a9ceef24c0bace8f1c13b472dab59ace9", three, x.tools, x.on)).toMatchObject({ step: { step: "refused", why: expect.stringMatching(/demo treasury/) } });
    expect(x.sent).toHaveLength(0);
  });
});
