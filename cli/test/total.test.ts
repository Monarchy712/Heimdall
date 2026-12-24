import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionResult, getAddress, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import type { Scope } from "../core/calls.js";
import { usedFor, disclosuresIn } from "../core/choose.js";
import { gapsIn } from "../core/confirm.js";
import { tokenDoubt } from "../core/disclosure.js";
import { low } from "../core/events.js";
import { checkTotal, DISCLOSE_WITH, findTotal, knownContract, loadDisclosures, sendTotal, whyRefused, type TotalStep } from "../core/total.js";
import { load, type View } from "../core/load.js";
import { reduce } from "../core/reducer.js";
import type { Pending, Tools } from "../core/send.js";
import { ACL_ABI, DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import type { Followed, Hex, RawLog, Rpc } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { clock, failing, node, raw, siteOf, timeOf } from "./mocksite.js";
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

  const view = (over: Partial<View> = {}) => ({ phase: "current", state: reduce(world().events), meta: meta(["T"]), asOf: { block: 1_020, timestamp: timeOf(1_020) }, fresh: { by: "events", logs: [] }, saved: { file: null, index: { asOf: { block: 1_020 }, builtFrom: ["builder"], anchor: [], checked: [{ from: 0, to: 1_020 }] } }, ...over }) as unknown as View;
  const says = (name: string, o: { code?: Hex; total?: Hex } = {}) => ({
    ...node(name, new World(), 1_020),
    rpc: { ...node(name, new World(), 1_020).rpc, getCode: async () => o.code ?? "0x6001", call: async () => t2([true, encodeFunctionResult({ abi: DISCLOSURE_ABI, functionName: "disclosures", result: [getAddress(holder), 3n, true, false, getAddress(A("auditor")), getAddress(A("T")), o.total ?? H("total")] } as never)]) } as Rpc,
  });
  const saved0 = { logs: saved.logs, by: null, saved: 1_020 };
  const t2 = (r: [boolean, Hex]) => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[r]] as never);
  const d = disclosuresIn(saved.logs)[0]!;
  it("is complete, and asks the contract itself through somebody who supplied nothing", async () => {
    const r = (await checkTotal(d, saved0, view(), { views: [says("builder"), says("events"), says("third")], second: [] }))!;
    expect(r).toMatchObject({ result: "COMPLETE", payments: 3, missing: [], contract: { by: "third", same: true, genuine: false } });
    expect((await checkTotal(d, saved0, view(), { views: [says("third", { total: H("another") })], second: [] }))!.contract).toMatchObject({ same: false });
    expect((await checkTotal(d, saved0, view(), { views: [failing("down")], second: [] }))!.contract).toBeNull();
  });
  it("names a missing payment", async () => {
    const r = await checkTotal({ ...d, amounts: three.slice(0, 2) }, saved0, view(), { views: [says("third")], second: [] });
    expect(r).toMatchObject({ result: "NOT COMPLETE", missing: [{ amount: H("p3") }] });
  });
  it("gives no verdict if the token knows a newer balance than the history: a payment is missing", async () => {
    const check = (same: boolean) => ({ balances: [{ token: A("T"), symbol: "T", same }, { token: A("U"), symbol: "U", same: false }] }) as View["check"];
    expect(await checkTotal(d, saved0, view({ check: check(false) }), { views: [says("third")], second: [] })).toBeNull();
    expect((await checkTotal(d, saved0, view({ check: check(true) }), { views: [says("third")], second: [] }))!.result).toBe("COMPLETE");
  });
  it("says nothing about a period that this history does not cover yet", async () => {
    expect(await checkTotal(d, saved0, view({ phase: "stale", asOf: { block: 1_002, timestamp: timeOf(1_002) } }), { views: [says("third")], second: [] })).toBeNull();
  });
});

/** The holder got p1, p2 and p3 after the saved history, and one provider leaves p2 out (P6-A2). */
describe("a hidden payment never gives COMPLETE (P6-A2)", () => {
  const before = () => new World().transfer("T", "payer", "holder", "p0");
  const after = (w: World) => w.transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p3").transfer("U", "payer", "other", "u1");
  const cut = before().block;
  const real = after(before());
  const last = real.block;
  /** the same history, without every event of the transaction that paid p2 */
  const hiding = () => {
    const w = after(before());
    const tx = w.events.find((e) => e.kind === "transfer" && e.amount === H("p2"))!.hash;
    w.events = w.events.filter((e) => e.hash !== tx);
    return w;
  };
  /** a provider that knows the events of the total as well */
  const knows = (n: ReturnType<typeof node>, logs: SlimLog[]) => {
    const { getLogs } = n.rpc;
    n.rpc = { ...n.rpc, getLogs: async (f, a, b) => ([f.address].flat().some((c) => c && low(c) === SD) ? logs.map(raw).filter((l) => BigInt(l.blockNumber) >= a && BigInt(l.blockNumber) <= b) : getLogs(f, a, b)) };
    return n;
  };
  const go = async (amounts: Hex[], o: { events: World; second: ReturnType<typeof node>[]; from?: number; to?: number; theirs?: Hex[] | null }) => {
    const view = await load(holder, siteOf(before(), cut), { events: [node("publicnode", o.events, last)], views: [node("view", real, last)] }, undefined, clock(last));
    expect(view.check!.balances).toMatchObject([{ same: true }]); // the newest payment is known, so the balance fits
    const made = (x: Hex[]) => disclosureLogs({ block: last, amounts: x, from: o.from ?? cut + 1, to: o.to ?? last });
    const logs = made(amounts);
    const theirs = o.theirs === null ? [] : made(o.theirs ?? amounts);
    return (await checkTotal(disclosuresIn(logs)[0]!, { logs, by: "publicnode", saved: cut }, view, { views: [node("view", real, last)], second: o.second.map((n) => knows(n, theirs)) }))!;
  };
  const partial = [H("p1"), H("p3")];

  it("the newest balance fits, but p2 is missing: another provider names it, and there is no COMPLETE", async () => {
    const r = await go(partial, { events: hiding(), second: [node("thirdweb", real, last)] });
    expect(r.result).toBe("NOT CONFIRMED");
    expect(r.confirmed).toMatchObject({ to: cut + 1, by: "thirdweb", differs: [{ block: cut + 2, only: "thirdweb", not: "publicnode" }] });
    expect(r.conclusion).toMatch(/^NOT CONFIRMED: thirdweb reports a payment in block \d+ that publicnode does not/);
    expect(r.conclusion).not.toMatch(/COMPLETE/);
  });
  it("nobody can confirm it: it says up to which block the payments are confirmed", async () => {
    for (const second of [[], [failing("down")], [node("publicnode", real, last)]]) {
      const r = await go(partial, { events: hiding(), second });
      expect(r).toMatchObject({ result: "NOT CONFIRMED", confirmed: { to: cut, by: null, differs: [] } });
      expect(r.conclusion).toContain(`Payments are confirmed up to block ${cut}`);
      expect(r.conclusion).not.toMatch(/COMPLETE/);
    }
  });
  it("a provider that lies behind, or gives an empty answer for everything, confirms nothing", async () => {
    const behind = node("behind", real, last - 1);
    const empty = node("empty", new World(), last);
    for (const second of [[behind], [empty], [behind, empty]]) expect((await go(three, { events: real, second })).result).toBe("NOT CONFIRMED");
    expect(await go(three, { events: real, second: [behind, empty, node("sentio", real, last)] })).toMatchObject({ result: "COMPLETE", confirmed: { to: last, by: "sentio" } });
  });
  it("is COMPLETE if a second provider names the same payments, and asks nobody about a period that the saved history covers", async () => {
    expect(await go(three, { events: real, second: [node("thirdweb", real, last)] })).toMatchObject({ result: "COMPLETE", payments: 3, confirmed: { to: last, by: "thirdweb" } });
    expect(await go([H("p0")], { events: real, second: [node("thirdweb", real, last)], from: cut - 1, to: cut })).toMatchObject({ result: "COMPLETE", confirmed: { to: cut, by: null } });
  });
  it("an invented payment is no proof that the holder left one out", async () => {
    const r = await go(three, { events: after(before()).transfer("T", "payer", "holder", "p9"), second: [node("thirdweb", real, last)], to: last });
    expect(r.result).toBe("COMPLETE"); // p9 is after the period
    const fake = after(before());
    fake.events.splice(-1, 0, { ...fake.events.find((e) => e.kind === "transfer" && e.amount === H("p2"))!, amount: H("p9"), log: 90 } as (typeof fake.events)[number]);
    const x = await go(three, { events: fake, second: [node("thirdweb", real, last)] });
    expect(x).toMatchObject({ result: "NOT CONFIRMED", confirmed: { differs: [{ only: "publicnode", not: "thirdweb" }] } });
  });
  it("a total that only one provider knows is compared with another one as well", async () => {
    const second = () => [node("thirdweb", real, last)];
    const other = await go(three, { events: real, second: second(), theirs: [H("p1"), H("p2"), H("x")] });
    expect(other).toMatchObject({ result: "NOT CONFIRMED", confirmed: { whole: true } });
    expect(other.conclusion).toMatch(/reports an event of this total/);
    expect((await go(three, { events: real, second: second(), theirs: null })).result).toBe("NOT CONFIRMED");
  });
  it("the blocks of a period that nobody confirmed", () => {
    const c = (...r: [number, number][]) => r.map(([from, to]) => ({ from, to }));
    expect(gapsIn(c([0, 10]), 3, 10)).toEqual([]);
    expect(gapsIn(c([0, 10]), 3, 12)).toEqual([[11, 12]]);
    expect(gapsIn([], 3, 12)).toEqual([[3, 12]]);
    expect(gapsIn(c([8, 9], [0, 4], [5, 6]), 2, 12)).toEqual([[7, 7], [10, 12]]);
    expect(gapsIn(c([20, 30]), 2, 12)).toEqual([[2, 12]]);
    expect(gapsIn(c([5, 30]), 2, 12)).toEqual([[2, 4]]);
  });
});

/** Any contract can call itself cUSDCMock, and a total in it says nothing about the real one (P6-A3). */
describe("a token that is not in Zama's list changes the verdict itself (P6-A3)", () => {
  const w = () => new World().transfer("U", "payer", "holder", "p1").transfer("U", "payer", "holder", "p2").transfer("T", "payer", "holder", "p3").transfer("T", "payer", "holder", "p4");
  const total = async (token: string, amounts: string[], o: { registry?: null; token?: Hex } = {}) => {
    const x = w();
    const view = await load(holder, siteOf(x, x.block), { events: [node("publicnode", x, x.block)], views: [node("view", x, x.block), node("other", x, x.block)] }, undefined, clock(x.block));
    if (o.registry === null) view.check!.registry = null;
    const d = { ...disclosuresIn(disclosureLogs({ block: x.block, amounts: amounts.map(H), from: 1_001, to: x.block }))[0]!, token: A(token) };
    return (await checkTotal(d, { logs: [], by: null, saved: x.block }, view, { views: [], second: [] }))!;
  };
  it("a listed token gives a plain COMPLETE", async () => {
    const r = await total("T", ["p3", "p4"]);
    expect(r).toMatchObject({ result: "COMPLETE", token: null });
    expect(r.conclusion).toMatch(/^COMPLETE: /);
  });
  it("another one is named with its address in the first sentence", async () => {
    const r = await total("U", ["p1", "p2"]);
    expect(r).toMatchObject({ result: "COMPLETE", token: { listed: false, ours: false } });
    expect(r.conclusion).toMatch(/^COMPLETE, but the token is not in Zama's list: the total holds all 2 payments to 0x\w+ in a token that calls itself "U" \(0x\w{40}\)/);
    expect(r.conclusion.toLowerCase()).toContain(A("U"));
  });
  it("a list that cannot be read is no reason to trust the name", async () => {
    const r = await total("T", ["p3", "p4"], { registry: null });
    expect(r).toMatchObject({ result: "COMPLETE", token: { listed: null } });
    expect(r.conclusion).toMatch(/^COMPLETE, but we could not look up the token/);
  });
  it("our own demo tokens are explained, and no exception", () => {
    const ours = Object.entries(deployments()).filter(([k]) => /^Demo\w*Token$/.test(k)).map(([, d]) => low(d.address));
    expect([...CHAIN.demoTokens].sort()).toEqual(ours.sort());
    for (const t of ours) expect(tokenDoubt(t, false)).toMatchObject({ ours: true, long: expect.stringMatching(/demo token.*worth nothing/) });
    expect(tokenDoubt(A("U"), false)!.long).toMatch(/Compare the address/);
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
          const logs = x.to === DISCLOSE_WITH ? disclosureLogs({ block: 1_990, amounts: three, from: 1_001, to: 1_003 }).map(raw).map((l) => ({ ...l, transactionHash: hash })) : [];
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
