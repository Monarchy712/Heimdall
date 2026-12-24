import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import { blocksAt, choose, disclosuresIn } from "../core/choose.js";
import { confirmDelegations, confirmPayments, gapsIn } from "../core/confirm.js";
import { checkDisclosure, expiriesToDate, sharedWith, type Disclosure, type Sure } from "../core/disclosure.js";
import { low, toEvent } from "../core/events.js";
import { load, type View } from "../core/load.js";
import { reduce } from "../core/reducer.js";
import { checkTotal, confirmNewest, DISCLOSE_WITH } from "../core/total.js";
import { weigh } from "../core/weigh.js";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { clock, node, siteOf, timeOf } from "./mocksite.js";
import { A, encode, FOREVER, H, meta, World } from "./world.js";
const NOW = 1_800_000_000;

const m = meta(["T", "U"], ["T", "U"]);
const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
const holder = A("holder");
/** One closed disclosure, as the deployed contract emits it for whatever amounts the holder can read. */
function made(o: { amounts: Hex[]; from?: number; to: number; direction?: 0 | 1; contract?: string; block?: number }): SlimLog[] {
  const block = o.block ?? o.to + 1;
  const topics = (eventName: "Opened" | "Added" | "Closed") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id: 1n, holder, auditor: A("auditor") } } as never) as Hex[];
  const at = (n: number, x: Hex[], data: Hex): SlimLog => [block, 0, 50 + n, `0x${block.toString(16).padStart(64, "0")}`, (o.contract ?? DISCLOSE_WITH).toLowerCase() as Hex, x, data];
  return [
    at(0, topics("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A("T"), o.direction ?? 0, BigInt(o.from ?? 1_001), BigInt(o.to), stringToHex("Q4", { size: 32 })])),
    at(1, topics("Added"), t(["bytes32[]"], [o.amounts])),
    at(2, topics("Closed"), t(["bytes32", "uint256"], [H("total"), BigInt(o.amounts.length)])),
  ];
}
const sure: Sure = { payments: { to: 9_999, whole: true, by: "second", differs: [] }, total: { whole: true, differs: [] }, listed: true };
const verdict = (w: World, amounts: string[], o: { from?: number; to?: number; direction?: 0 | 1 } = {}, others: Disclosure[] = []) => {
  const d = disclosuresIn(made({ amounts: amounts.map(H), to: w.block, ...o }))[0]!;
  return checkDisclosure(reduce(w.events.map(encode).map(toEvent)), d, timeOf(w.block), m, sure, new Map(), others);
};

describe("COMPLETE and what is really in the total", () => {
  const w = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "0", "holder", "mint1").transfer("T", "0", "holder", "mint2");
  it("control: a total of the two payments is COMPLETE", () => expect(verdict(w(), ["p1", "p2"]).result).toBe("COMPLETE"));
  it("does not say 'and nothing else' about a total that also holds tokens the holder minted for itself", () => {
    const r = verdict(w(), ["p1", "p2", "mint1"]);
    expect(r.mintsAndBurns.filter((x) => x.included)).toHaveLength(1);
    expect(r.conclusion).not.toMatch(/^COMPLETE: .*nothing else/);
  });
  it("does not say COMPLETE about a total that holds no payment at all, only two mints", () => {
    const r = verdict(new World().transfer("T", "0", "holder", "mint1").transfer("T", "0", "holder", "mint2"), ["mint1", "mint2"]);
    expect(r.payments).toBe(0);
    expect(r.result).not.toBe("COMPLETE");
  });
  it("says that a 'received' payment came from the holder itself", () => {
    // The same 1,000 tokens sent to itself twice: "received" grows by 2,000.
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("T", "holder", "holder", "self1").transfer("T", "holder", "holder", "self2");
    const r = verdict(x, ["p1", "self1", "self2"]);
    expect(r.payments).toBe(3);
    expect(JSON.stringify(r)).toMatch(/itself/);
  });
  it("counts one missing payment once: an amount that was paid twice and is in the total once", () => {
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p1");
    const r = verdict(x, ["p1", "p2"]);
    expect(r.conclusion).toMatch(/^NOT COMPLETE: 1 payment missing/);
  });
});

describe("strangers and the auditor's delegations", () => {
  it("delegations of strangers to the auditor, that ended, cost no question to the chain", async () => {
    // Anybody can make the auditor its delegate, for any contract, for a few minutes, 100 times in one transaction.
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2");
    for (let i = 0; i < 100; i++) x.tx((y) => y.delegate("stranger", "auditor", `contract ${i}`, BigInt(timeOf(1_050 + i))));
    const s = reduce(x.events.map(encode).map(toEvent));
    const last = 1_400;
    const dates = expiriesToDate(s, { holder, auditor: A("auditor") }, timeOf(last));
    let asked = 0;
    // The real distances: from the first block of the access list to today.
    const [first, now] = [Number(CHAIN.aclDeployBlock), 150_033_549];
    await blocksAt(dates.map((_, i) => BigInt(first + 1_000 + i * 90_000)), async (b) => (asked++, b), first, now, 15);
    expect({ dates: dates.length, asked }).toEqual({ dates: 0, asked: 0 });
  });
  it("does not tell the holder to end a delegation that only the token can end", () => {
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").tx((y) => y.delegate("T", "auditor", "*", FOREVER));
    const r = choose(reduce(x.events), { holder, auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_100 }, timeOf(1_100), m);
    expect(r.problem!.code).toBe("reader of the token");
    expect(r.problem!.text).not.toMatch(/End that permission first/);
  });
});

describe("the holder's side", () => {
  it("does not let a total through that wraps around at 2^64: the auditor would read a wrong number", () => {
    const big = 2n ** 63n;
    // 2^63 + 2^63 + 40 is 40 for an encrypted uint64.
    const r = weigh([big, big, 40n]);
    expect(String(r.refuse ?? r.warn)).toMatch(/add up to more than an encrypted/);
  });
});

describe("which blocks are confirmed", () => {
  const w = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2");
  it("names no block as confirmed that nobody confirmed", async () => {
    // The hourly job confirmed up to 1000. The period starts at 1500, and no second provider answers.
    const r = await confirmPayments({ holder, token: A("T"), direction: "in", firstBlock: 1_500, lastBlock: 1_600 }, { checked: [{ from: 0, to: 1_000 }], logs: [], from: "first" }, []);
    expect(r.whole).toBe(false);
    expect(r.to).toBeLessThan(1_500); // no block of the period, and the form and the command say so
  });
  it("a period that begins before the access list existed can be confirmed", async () => {
    // The contract accepts any first block, for example 1 for 'since the beginning'. No encrypted payment can be older than the access list.
    const x = w();
    const deploy = Number(CHAIN.aclDeployBlock);
    x.events = x.events.map((e) => ({ ...e, block: e.block + deploy }));
    const head = x.block + deploy + 10;
    const n = { ...node("second", x, head), window: 10_000 };
    const r = await confirmPayments({ holder, token: A("T"), direction: "in", firstBlock: 1, lastBlock: head - 5 }, { checked: [{ from: deploy, to: head }], logs: x.events.map(encode), from: "first" }, [n]);
    expect(r.whole).toBe(true);
  });
  it("control: the part of that period which nobody can confirm is only the time before the access list", () => {
    const deploy = Number(CHAIN.aclDeployBlock);
    expect(gapsIn([{ from: deploy, to: deploy + 100 }], 1, deploy + 50)).toEqual([[1, deploy - 1]]);
  });
});

describe("the page's check", () => {
  const w = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2");
  const page = async (x: World, amounts: string[], disclosures: (c: Hex, id: bigint) => Hex | null, contract?: string) => {
    const head = x.block + 5;
    const views = ["bnbchain", "sentio"].map((n) => node(n, x, head, { disclosures }));
    const view: View = await load(holder, siteOf(x, x.block), { events: [node("publicnode", x, head)], views }, undefined, clock(head));
    const logs = made({ amounts: amounts.map(H), to: x.block, block: x.block, ...(contract ? { contract } : {}) });
    return { view, r: (await checkTotal(disclosuresIn(logs)[0]!, { logs, by: null, saved: head }, view, { views, second: [] }))! };
  };
  it("asks version 1 of the contract too, which has no 'cancelled' in its answer", async () => {
    // Version 1: struct { holder, count, closed, auditor, token, total } (git show bbb2c21:src/ScopedDisclosure.sol, lines 21 to 29).
    const v1 = encodeAbiParameters(["address", "uint64", "bool", "address", "address", "bytes32"].map((type) => ({ type })), [holder, 2n, true, A("auditor"), A("T"), H("total")] as never);
    const { r } = await page(w(), ["p1", "p2"], () => v1, CHAIN.disclosureContracts[0]);
    expect(r.result).toBe("COMPLETE");
    // Every provider answered. The page says: "The contract itself was not asked. No second provider answered".
    expect(r.contract).toMatchObject({ same: true });
  });
  it("control: version 2", async () => {
    const v2 = encodeFunctionResult({ abi: DISCLOSURE_ABI, functionName: "disclosures", result: [getAddress(holder), 2n, true, false, getAddress(A("auditor")), getAddress(A("T")), H("total")] });
    expect((await page(w(), ["p1", "p2"], () => v2)).r.contract).toMatchObject({ same: true });
  });
  it("says no more about a wrong amount than the page can know: it has the holder's own transfers only", async () => {
    // The holder may read a payment between two others, for example of its second wallet, and adds it.
    const x = w().transfer("T", "client", "second wallet", "theirs").tx((y) => y.allow("second wallet", "holder", "theirs"));
    const { r } = await page(x, ["p1", "p2", "theirs"], () => null);
    expect(verdict(x, ["p1", "p2", "theirs"]).extra).toEqual([{ amount: H("theirs"), reason: "a payment between other accounts" }]);
    expect(r.extra).toEqual([{ amount: H("theirs"), reason: "not the amount of any T transfer of this holder" }]);
  });
});

describe("one provider alone never gives COMPLETE (THREAT_MODEL, 'A provider that lies')", () => {
  // p1, p2 and p3 are in the saved, confirmed history. The holder left p2 out of the total.
  const real = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p3");
  const cut = real().block;
  const go = async (events: World) => {
    const head = cut + 10;
    const truth = [node("bnbchain", real(), head), node("sentio", real(), head)];
    const view = await load(holder, siteOf(real(), cut), { events: [node("publicnode", events, head)], views: truth }, undefined, clock(head));
    const logs = made({ amounts: [H("p1"), H("p3")], to: cut, block: cut });
    return { view, r: (await checkTotal(disclosuresIn(logs)[0]!, { logs, by: null, saved: cut }, view, { views: truth, second: [node("thirdweb", real(), head)] }))! };
  };
  it("control: p2 is missing", async () => expect((await go(real())).r).toMatchObject({ result: "NOT COMPLETE", missing: [{ amount: H("p2") }] }));
  it("an access that one provider invents does not turn a missing payment into one that 'the auditor can read directly'", async () => {
    const lie = real();
    lie.block = cut + 2;
    lie.tx((x) => x.allow("holder", "auditor", "p2"));
    const { r } = await go(lie);
    expect(r).toMatchObject({ result: "NOT CONFIRMED", apartConfirmed: false });
    expect(r.conclusion).toMatch(/only one provider says that the auditor can read the 1 payment/);
  });
  it("nor does an invented 'public' event", async () => {
    const lie = real();
    lie.block = cut + 2;
    lie.tx((x) => x.open("holder", "p2"));
    expect((await go(lie)).r.result).not.toBe("COMPLETE");
  });
});

describe("what an auditor can work out", () => {
  it("tells the holder that the payer gave the same auditor a total with two of these three payments", () => {
    // out of payer: p1 + p2. To holder: p1 + p2 + p3. The auditor subtracts and has p3. Both totals are public events.
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("T", "payer", "holder", "p2").transfer("T", "shop", "holder", "p3");
    const other = disclosuresIn(made({ amounts: [H("p1"), H("p2")], to: x.block, direction: 1 })).map((d) => ({ ...d, holder: A("payer") as typeof d.holder }));
    const amounts = ["p1", "p2", "p3"].map(H);
    expect(sharedWith(other, { holder, auditor: A("auditor"), amounts })).toMatch(/2 payments are in both\. The auditor can subtract/);
    expect(verdict(x, ["p1", "p2", "p3"], {}, other).warnings.join()).toMatch(/2 payments are in both/);
    // The very same payments tell nothing new, and neither does a total for somebody else or one that was cancelled.
    expect(sharedWith(other, { holder, auditor: A("auditor"), amounts: amounts.slice(0, 2) })).toBeNull();
    expect(sharedWith(other, { holder, auditor: A("other"), amounts })).toBeNull();
    expect(sharedWith(other.map((d) => ({ ...d, cancelled: d.opened })), { holder, auditor: A("auditor"), amounts })).toBeNull();
  });
});

describe("one provider hides that the auditor was a delegate", () => {
  // Confirmed history: p1, p2, p3. In the newest blocks the holder made the auditor its delegate, and ended it.
  const paid = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p3");
  const cut = paid().block;
  const real = () => paid().tx((x) => x.delegate("holder", "auditor", "T", FOREVER)).tx((x) => x.delegate("holder", "auditor", "T", 0n));
  const go = async (events: World) => {
    const head = cut + 10;
    const truth = [node("bnbchain", real(), head), node("sentio", real(), head)];
    const view = await load(holder, siteOf(paid(), cut), { events: [node("publicnode", events, head)], views: truth }, undefined, clock(head));
    const logs = made({ amounts: ["p1", "p2", "p3"].map(H), to: cut, block: cut });
    const r = (await checkTotal(disclosuresIn(logs)[0]!, { logs, by: null, saved: cut }, view, { views: truth, second: [node("thirdweb", real(), head)] }))!;
    const form = choose(view.state, { holder, auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: cut }, view.asOf.timestamp, view.meta);
    return { r, form, newest: await confirmNewest(A("auditor"), view, [node("thirdweb", real(), head)]) };
  };
  it("control: an honest provider. The page warns, and the form refuses", async () => {
    const { r, form } = await go(real());
    expect(r.known).toHaveLength(3);
    expect(form.problem!.code).toBe("known");
  });
  it("the auditor's page warns, or does not say COMPLETE", async () => {
    const { r } = await go(paid());
    expect({ result: r.result, warnings: r.warnings }).not.toEqual({ result: "COMPLETE", warnings: [] });
  });
  it("the holder's form is told that the providers disagree, and offers no button", async () => {
    const { newest } = await go(paid());
    expect(newest).toMatchObject({ whole: false, differs: [{ only: "thirdweb", not: "publicnode" }, {}] });
    expect((await go(real())).newest).toEqual({ whole: true, differs: [] });
  });
});

it("a payment the holder cannot read, open to an ended delegate of the payer: says 'not readable'", () => {
  // This token opens the new balance to the holder, but the amount to the payer only.
  const hidden = (w: World, p: string) => w.tx((x) => x.allow("T", "T", `holder:${p}`).allow("T", "holder", `holder:${p}`).allow("T", "payer", p).allow("T", "T", p).transferEvent("T", "payer", "holder", p));
  const w = new World().tx((x) => x.delegate("payer", "auditor", "T", BigInt(NOW - 1000)));
  hidden(w, "p1"); hidden(w, "p2");
  w.transfer("T", "shop", "holder", "p3").transfer("T", "shop", "holder", "p4");
  const s = reduce(w.events);
  const ids = { holder: A("holder"), auditor: A("auditor") };
  const dates = expiriesToDate(s, ids, NOW);
  const r = choose(s, { ...ids, token: A("T"), direction: "in", from: 1_001, to: 1_100 }, NOW, meta(["T"], ["T"]), new Map(), new Map(dates.map((d) => [d, 1_050])));
  expect(r.problem).toMatchObject({ code: "not readable" });
  expect(r.since).toMatchObject({ payments: 2 });
});
it("a second provider that is too busy gets one more chance, and then the next one is asked: a person waits for this", async () => {
  const w = new World().transfer("T", "payer", "holder", "p1").tx((x) => x.delegate("holder", "auditor", "T", FOREVER));
  const logs = w.events.map((e) => encode(e));
  let asked = 0;
  const busy = node("busy", w, 1_020);
  const none = { ...busy, rpc: { ...busy.rpc, getLogs: async () => { asked++; throw new Error("429 Too Many Requests"); } } as unknown as Rpc };
  const t0 = Date.now();
  const r = await confirmDelegations(A("auditor"), 1_020, { checked: [], logs, from: "first" }, [none, node("next", w, 1_020)]);
  expect(r).toEqual({ whole: true, differs: [] });
  expect(asked).toBeLessThanOrEqual(4); // two proofs at the same time, each asked twice
  expect(Date.now() - t0).toBeLessThan(3_000);
});
it("the verdict does not wait for a slow answer about the newest permissions, and says that it is still open", async () => {
  const w = new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2");
  const at = { block: 1_003, tx: H("tx") };
  const d: Disclosure = { id: "7", contract: low(DISCLOSE_WITH), holder: A("holder"), auditor: A("auditor"), token: A("T"), direction: "in", firstBlock: 1_001, lastBlock: 1_002, label: "Q4", amounts: ["p1", "p2"].map(H), total: H("total"), opened: at, batches: [{ ...at, amounts: 2 }], closed: at, cancelled: null };
  const slow = node("slow", w, 1_020);
  let go = () => {};
  const gate = new Promise<void>((ok) => (go = ok));
  const second = [{ ...slow, rpc: { ...slow.rpc, getLogs: async (...x: Parameters<Rpc["getLogs"]>) => (await gate, slow.rpc.getLogs(...x)) } as Rpc }];
  const logs = w.events.map((e) => encode(e));
  const view = { phase: "current", state: reduce(w.events), meta: meta(["T"], ["T"]), asOf: { block: 1_020, timestamp: timeOf(1_020) }, fresh: { by: "first", logs: [] }, check: { balances: [], registry: [A("T")] }, saved: { file: { logs }, index: { asOf: { block: 1_010 }, builtFrom: [], anchor: logs.slice(-2), checked: [{ from: 0, to: 1_010 }] } } } as unknown as View;
  const early: string[][] = [];
  const all = checkTotal(d, { logs: [], by: "first", saved: 1_010 }, view, { views: [], second }, (c) => (early.push([c.result, ...c.unsure]), go()), 20);
  expect((await all)!.unsure).toEqual([]);
  expect(early).toEqual([["COMPLETE", "Asking another provider about the newest permissions of this auditor…"]]);
});
