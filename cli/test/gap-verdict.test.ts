import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, getAddress, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import { askSecond, confirmPayments, gapsIn } from "../core/confirm.js";
import { checkDisclosure, type Disclosure, type Sure } from "../core/disclosure.js";
import { low } from "../core/events.js";
import { checkNow, load, validTokens, type Result, type View } from "../core/load.js";
import { reduce } from "../core/reducer.js";
import { checkTotal, confirmTotal, DISCLOSE_WITH, loadDisclosures } from "../core/total.js";
import { DISCLOSURE_ABI, TOPIC } from "../lib/abi.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";
import { onlyAsked } from "../lib/slim.js";
import { clock, node, siteOf, timeOf } from "./mocksite.js";
import { A, encode, H, meta, World } from "./world.js";

const MULTI = parseAbi(["struct Call { address target; bool allowFailure; bytes callData; }", "function aggregate3(Call[] calls)"]);
const w = new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p3");
const at = { block: 1_004, tx: H("tx") };
const d: Disclosure = { id: "7", contract: low(DISCLOSE_WITH), holder: A("holder"), auditor: A("auditor"), token: A("T"), direction: "in", firstBlock: 1_001, lastBlock: 1_003, label: "Q4", amounts: ["p1", "p2", "p3"].map(H), total: H("total"), opened: at, batches: [{ ...at, amounts: 3 }], closed: at, cancelled: null };
const sure: Sure = { payments: { to: 1_003, whole: true, by: "second", differs: [] }, total: { whole: true, differs: [] }, listed: true };

describe("COMPLETE", () => {
  const verdict = (s: Partial<Sure>) => checkDisclosure(reduce(w.events), d, timeOf(1_010), meta(["T"]), { ...sure, ...s }).result;
  it("needs both: the payments confirmed, and the events of the total confirmed", () => {
    expect(verdict({})).toBe("COMPLETE");
    expect(verdict({ payments: { ...sure.payments, to: 1_002, whole: false } })).toBe("NOT CONFIRMED");
    expect(verdict({ total: { whole: false, differs: [] } })).toBe("NOT CONFIRMED");
  });
  it("needs a second provider for the block in which the total was closed as well", async () => {
    const saved = { block: 1_005 };
    const all = { logs: [], by: "first", saved: saved.block };
    const known = { checked: [{ from: 0, to: 1_020 }], logs: w.events.map(encode) };
    expect(await confirmTotal(d, all, known, [])).toEqual({ whole: true, differs: [] });
    expect(await confirmTotal({ ...d, closed: { block: 1_009, tx: H("later") } }, all, known, [])).toEqual({ whole: false, differs: [] });
  });
  it("finds a total in the first block after the saved list, and in the newest one", async () => {
    const asked: [number, number][] = [];
    const p = node("p", new World(), 1_020);
    await loadDisclosures(async () => ({ block: 1_004, logs: [] }), [{ ...p, window: 7, rpc: { ...p.rpc, getLogs: async (_f, a, b) => (asked.push([Number(a), Number(b)]), []) } }]);
    expect(asked.sort((a, b) => a[0] - b[0])).toEqual([[1_005, 1_011], [1_012, 1_018], [1_019, 1_020]]);
  });
  it("what the auditor can read of another token says nothing about this total", () => {
    const both = new World().transfer("T", "payer", "holder", "p1").transfer("U", "payer", "holder", "u1").transfer("T", "payer", "holder", "p2").transfer("T", "payer", "holder", "p3").tx((x) => x.allow("holder", "auditor", "u1"));
    const r = checkDisclosure(reduce(both.events), { ...d, lastBlock: 1_004 }, timeOf(1_010), meta(["T", "U"], ["T", "U"]), sure);
    expect(r).toMatchObject({ result: "COMPLETE", warnings: [], known: [], elsewhere: [] });
  });
  it.each([["holder", 0, A("x")], ["number of payments", 1, 2n], ["closed", 2, false], ["cancelled", 3, true], ["auditor", 4, A("x")], ["token", 5, A("x")], ["total", 6, H("x")]])("the contract itself is not said to agree if it has another %s", async (_what, i, value) => {
    const said = async (r: unknown[]) => {
      const answer = encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[[true, encodeFunctionResult({ abi: DISCLOSURE_ABI, functionName: "disclosures", result: r } as never)]]] as never);
      const base = node("third", new World(), 1_020);
      const view = { phase: "current", state: reduce(w.events), meta: meta(["T"]), asOf: { block: 1_020, timestamp: timeOf(1_020) }, fresh: null, check: null, saved: { file: null, index: { asOf: { block: 1_020 }, builtFrom: ["builder"], anchor: [], checked: [{ from: 0, to: 1_020 }] } } } as unknown as View;
      return (await checkTotal(d, { logs: [], by: null, saved: 1_020 }, view, { views: [{ ...base, rpc: { ...base.rpc, getCode: async () => "0x6001", call: async () => answer } as Rpc }], second: [] }))!.contract!.same;
    };
    const right = [A("holder"), 3n, true, false, A("auditor"), A("T"), H("total")];
    expect(await said(right)).toBe(true);
    expect(await said(right.map((x, k) => (k === i ? value : x)))).toBe(false);
  });
});

describe("a second provider", () => {
  it("proves nothing with its silence if there is no event that it must return", async () => {
    const q = { filter: { address: A("T"), topics: [[TOPIC.TRANSFER_V1]] }, gaps: [[1_001, 1_003]] as [number, number][], mine: [], from: "first" };
    expect(await askSecond({ ...q, known: [] }, [node("silent", new World(), 1_020)])).toBeNull();
  });
  it("that has one more payment does not confirm the period", async () => {
    const mine = w.events.filter((e) => !(e.kind === "transfer" && e.amount === H("p2"))).map(encode);
    const r = await confirmPayments({ holder: A("holder"), token: A("T"), direction: "in", firstBlock: 1_001, lastBlock: 1_003 }, { checked: [], logs: mine, from: "first" }, [node("second", w, 1_020)]);
    expect(r).toMatchObject({ whole: false, by: "second", to: 1_001, differs: [{ block: 1_002, only: "second", not: "first" }] });
  });
  it("is not asked again about blocks that lie inside a longer confirmed stretch", () => {
    expect(gapsIn([{ from: 1, to: 10 }, { from: 2, to: 5 }], 1, 12)).toEqual([[11, 12]]);
  });
  it("may not answer with the event of another contract", () => {
    const log = (address: Hex): RawLog => ({ address, topics: [TOPIC.TRANSFER_V1], data: "0x", blockNumber: "0x5", blockHash: H("b"), transactionHash: H("t"), transactionIndex: "0x0", logIndex: "0x0" });
    const f = { address: A("T"), topics: [[TOPIC.TRANSFER_V1]] };
    expect(onlyAsked([log(A("T"))], f, 1, 9)).toHaveLength(1);
    expect(() => onlyAsked([log(A("fake"))], f, 1, 9)).toThrow(/nobody asked for/);
  });
});

describe("the page", () => {
  it("a token that Zama withdrew is not in the list", () => {
    expect(validTokens([{ confidentialTokenAddress: getAddress(A("T")), isValid: false }, { confidentialTokenAddress: getAddress(A("U")), isValid: true }])).toEqual([A("U")]);
    expect(validTokens(null)).toBeNull();
  });
  it("a finding with several values is confirmed only if the chain agrees about each of them", async () => {
    const value = (handle: string, account: string) => ({ type: "value" as const, handle: H(handle), account: A(account) });
    const findings = [{ id: "one gone", ask: [value("other", "payer"), value("p1", "payer")] }, { id: "both there", ask: [value("p3", "payer"), value("p1", "payer")] }];
    const r = { map: { holder: A("holder") }, plan: { findings }, state: reduce(w.events), meta: meta(["T"]), asOf: { block: 1_020 } } as unknown as Result;
    expect((await checkNow(r, node("x", w, 1_020), true, clock(1_020))).findings).toEqual({ "one gone": false, "both there": true });
  });
  const later = () => new World().transfer("T", "payer", "holder", "p1").tx((x) => x.allow("app", "holder", "v")).transfer("N", "payer", "holder", "n1");
  /** The shared mock answers a question for decimals only when it is asked alone. Here each part of a bundle is asked alone. */
  const names = (n: string) => {
    const base = node(n, later(), 1_010);
    const call = async (to: Hex, data: Hex, block: bigint | "latest"): Promise<Hex> => {
      if (!data.startsWith("0x82ad56cb")) return base.rpc.call(to, data, block);
      const parts = decodeFunctionData({ abi: MULTI, data }).args[0];
      const r = await Promise.all(parts.map((c) => base.rpc.call(c.target, c.callData, block).then((returnData) => ({ success: true, returnData }), () => ({ success: false, returnData: "0x" as Hex }))));
      return encodeAbiParameters([{ type: "tuple[]", components: [{ name: "success", type: "bool" }, { name: "returnData", type: "bytes" }] }], [r]);
    };
    return { ...base, rpc: { ...base.rpc, call } as Rpc };
  };
  const page = (views: string[]) => load(A("holder"), siteOf(later(), 1_001), { events: [node("a", later(), 1_010)], views: views.map(names) }, undefined, clock(1_010));
  it("says that a value which came after the saved history may be older, unless its receipt proves the opposite", async () => {
    const v = await page(["b"]);
    expect(v.fresh!.unsure.has(H("v"))).toBe(true);
    expect(v.map.summary.mayBeOlder).toBeGreaterThan(0);
  });
  it("does not know the decimals of a new token from the provider alone that named it", async () => {
    expect((await page(["b", "a"])).meta.tokens[A("N")]!.decimals).toBeNull();
    expect((await page(["b", "c"])).meta.tokens[A("N")]!.decimals).toBe(6);
  });
});
