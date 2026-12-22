import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import { disclosuresIn } from "../core/choose.js";
import { low } from "../core/events.js";
import { load, type Provider, type View } from "../core/load.js";
import { headlineOf, overview } from "../core/overview.js";
import { bucketOf } from "../core/site.js";
import { sendFix, type FixStep, type Tools } from "../core/send.js";
import { checkTotal, DISCLOSE_WITH, findTotal, loadDisclosures } from "../core/total.js";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { clock, NEVER, node, NOW, raw, siteOf, timeOf } from "./mocksite.js";
import { A, encode, H, World } from "./world.js";

const holder = A("holder");
const SD = low(DISCLOSE_WITH);
/** PublicNode as web/app/site.ts describes it: it wants to know the contracts, at most 10 at once. */
const publicnode = (w: World, head: number) => node("publicnode", w, head, { contracts: 10 });
const headline = (v: View) => headlineOf(overview(v.map, v.plan), v.phase).text;
const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
/** Opened, Added and Closed of one total, as the contract emits them. */
function totalLogs(o: { id: bigint; block: number; amounts: Hex[]; from: number; to: number; token?: string }): SlimLog[] {
  const topics = (eventName: "Opened" | "Added" | "Closed") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id: o.id, holder, auditor: A("auditor") } } as never) as Hex[];
  const at = (n: number, x: Hex[], data: Hex): SlimLog => [o.block, 0, n, `0x${o.block.toString(16).padStart(64, "0")}`, SD, x, data];
  return [
    at(50, topics("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A(o.token ?? "T"), 0, BigInt(o.from), BigInt(o.to), stringToHex("Q4", { size: 32 })])),
    at(51, topics("Added"), t(["bytes32[]"], [o.amounts])),
    at(52, topics("Closed"), t(["bytes32", "uint256"], [H("total"), BigInt(o.amounts.length)])),
  ];
}
/** A provider that also has the events of the totals. */
const withTotals = (p: Provider, logs: SlimLog[]): Provider => {
  const { getLogs } = p.rpc;
  const mine = logs.map(raw);
  return { ...p, rpc: { ...p.rpc, getLogs: async (f, a, b) => ([f.address].flat().some((c) => c && low(c) === SD) ? mine.filter((l) => BigInt(l.blockNumber) >= a && BigInt(l.blockNumber) <= b && (!f.topics[1] || f.topics[1] === l.topics[1])) : getLogs(f, a, b)) } };
};
/** One liar: it adds these logs to every answer about some contracts, whatever blocks were asked for. */
const adds = (p: Provider, about: (f: Parameters<Rpc["getLogs"]>[0]) => boolean, logs: SlimLog[]): Provider => {
  const { getLogs } = p.rpc;
  return { ...p, rpc: { ...p.rpc, getLogs: async (f, a, b): Promise<RawLog[]> => [...(await getLogs(f, a, b)), ...(about(f) ? logs.map((l) => ({ ...raw(l), transactionIndex: `0x${l[1].toString(16)}` as Hex })) : [])] } };
};
const isToken = (f: { address?: unknown }) => [f.address].flat().some((c) => typeof c === "string" && low(c) === A("T"));
const isTotal = (f: { address?: unknown }) => [f.address].flat().some((c) => typeof c === "string" && low(c) === SD);

describe("one lying provider of events, with blocks that nobody asked for", () => {
  const w = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p3");
  /** p1 to p3 are in the saved history, which two providers confirmed. The total is newer than that. */
  const real = w().tx(() => {});
  const cut = w().block;
  const head = cut + 5;
  const site = () => siteOf(real, cut);

  it("A1 a total of p1 and p2 for the period of p1 to p3 is not COMPLETE because one provider says the period was shorter", async () => {
    const truth = totalLogs({ id: 1n, block: cut + 2, amounts: [H("p1"), H("p2")], from: 1_001, to: cut });
    // publicnode gives the same total with an earlier last block, and says that it was opened in a block of the saved history
    const lie = totalLogs({ id: 1n, block: cut, amounts: [H("p1"), H("p2")], from: 1_001, to: cut - 1 });
    // what the contract itself says about total 1. It is true, and it does not name the period
    const stored = () => encodeFunctionResult({ abi: DISCLOSURE_ABI, functionName: "disclosures", result: [getAddress(holder), 2n, true, false, getAddress(A("auditor")), getAddress(A("T")), H("total")] });
    const go = async (events: Provider) => {
      const views = [node("bnbchain", real, head, { disclosures: stored })];
      const view = await load(holder, site(), { events: [events], views }, undefined, clock(head));
      const all = await loadDisclosures(async () => ({ block: cut, logs: [] }), [events]);
      const d = findTotal(all, SD, "1");
      return d && checkTotal(d, all, view, { views, second: ["thirdweb", "sentio"].map((n) => withTotals(node(n, real, head), truth)) });
    };
    expect(await go(withTotals(publicnode(real, head), truth))).toMatchObject({ result: "NOT COMPLETE", contract: { same: true } });
    const r = await go(adds(publicnode(real, head), isTotal, lie));
    // now: COMPLETE, and { same: true }, so the page shows no other warning either. No total at all would be right too
    expect(r && `${r.result}, the contract agrees: ${r.contract?.same}`).not.toBe("COMPLETE, the contract agrees: true");
  });

  it("A2 a total that holds something else than payments is not COMPLETE because one provider invents an old payment", async () => {
    const amounts = [H("p1"), H("p2"), H("p3"), H("nopayment")];
    const logs = totalLogs({ id: 1n, block: cut + 2, amounts, from: 1_001, to: cut });
    const invented = encode(new World().transfer("T", "shop", "holder", "nopayment").events.at(-1)!);
    invented[0] = cut;
    invented[2] = 90;
    const second = ["thirdweb", "sentio"].map((n) => withTotals(node(n, real, head), logs));
    const views = [node("bnbchain", real, head)];
    const go = async (events: Provider) => {
      const view = await load(holder, site(), { events: [events], views }, undefined, clock(head));
      const all = await loadDisclosures(async () => ({ block: cut, logs: [] }), [events]);
      return (await checkTotal(findTotal(all, SD, "1")!, all, view, { views, second }))!.result;
    };
    const honest = withTotals(publicnode(real, head), logs);
    expect(await go(honest)).toBe("NOT COMPLETE");
    expect(await go(adds(honest, isToken, [invented]))).not.toBe("COMPLETE");
  });

  it("A4 a list of totals that is older than the index does not count as confirmed up to the index", async () => {
    // the tab loaded the list of totals up to block cut - 3, and the index an hour later
    const lie = totalLogs({ id: 1n, block: cut, amounts: [H("p1"), H("p2")], from: 1_001, to: cut - 1 });
    const truth = totalLogs({ id: 1n, block: cut, amounts: [H("p1"), H("p2")], from: 1_001, to: cut });
    const go = async (logs: SlimLog[]) => {
      const events = withTotals(publicnode(real, head), logs);
      const views = [node("bnbchain", real, head)];
      const view = await load(holder, site(), { events: [events], views }, undefined, clock(head));
      const all = await loadDisclosures(async () => ({ block: cut - 3, logs: [] }), [events]);
      return (await checkTotal(findTotal(all, SD, "1")!, all, view, { views, second: ["thirdweb", "sentio"].map((n) => withTotals(node(n, real, head), truth)) }))!.result;
    };
    expect(await go(truth)).toBe("NOT COMPLETE");
    expect(await go(lie)).not.toBe("COMPLETE");
  });

  it("A3 a permission in the confirmed history cannot be erased by one provider of new events", async () => {
    const x = new World().transfer("T", "payer", "holder", "p1").tx((y) => y.operator("T", "holder", "thief", NEVER));
    const given = x.events.at(-1)!;
    given.tx = 3; // it is not the first transaction of its block
    x.tx(() => {});
    const h = x.block + 3;
    const good = await load(holder, siteOf(x, x.block), { events: [publicnode(x, h)], views: [node("bnbchain", x, h)] }, undefined, clock(h));
    expect(headline(good)).toBe("1 permission you can end now");
    // the same block and log number, one transaction earlier: mergeLogs keeps the first of the two
    const fake = encode({ ...given, tx: 2, kind: "transfer", token: A("T"), layout: 1, from: A("a"), to: A("b"), amount: H("zz") } as never);
    const liar = adds(publicnode(x, h), isToken, [fake]);
    const bad = await load(holder, siteOf(x, x.block), { events: [liar], views: [node("bnbchain", x, h)] }, undefined, clock(h));
    expect(headline(bad)).not.toBe("Nothing for you to end");
  });
});

describe("one provider that gives a wrong time", () => {
  /** an operator until 2028, given in the saved history */
  const x = new World().transfer("T", "payer", "holder", "p1").tx((y) => y.operator("T", "holder", "thief", NOW + 30_000_000)).tx(() => {});
  const h = x.block + 3;
  const late = (p: Provider, time = BigInt(NOW + 40_000_000)): Provider => {
    const { getBlockHeader } = p.rpc;
    return { ...p, rpc: { ...p.rpc, getBlockHeader: async (n) => ({ ...(await getBlockHeader(n)), timestamp: time }) } };
  };
  it("B1 the provider that checks says it is next year: the operator is still listed", async () => {
    const v = await load(holder, siteOf(x, x.block), { events: [publicnode(x, h)], views: [late(node("bnbchain", x, h)), node("sentio", x, h)] }, undefined, clock(h));
    expect(headline(v)).not.toBe("Nothing for you to end");
  });
  it("B1b with a time that is large enough, permissions without an expiry disappear as well", async () => {
    const y = new World().transfer("T", "payer", "holder", "p1").tx((z) => z.operator("T", "holder", "thief", NEVER)).tx((z) => z.delegate("holder", "bob", "*", 2n ** 64n - 1n)).tx(() => {});
    const e = y.block + 3;
    const go = async (check: Provider) => headline(await load(holder, siteOf(y, y.block), { events: [publicnode(y, e)], views: [check, node("sentio", y, e)] }, undefined, clock(e)));
    expect(await go(node("bnbchain", y, e))).toBe("2 permissions you can end now");
    expect(await go(late(node("bnbchain", y, e), 2n ** 64n))).toBe("2 permissions you can end now");
  });
  it("B2 the provider of the new events says it is next year: the operator is still listed", async () => {
    const v = await load(holder, siteOf(x, x.block), { events: [late(publicnode(x, h)), node("thirdweb", x, h)], views: [node("bnbchain", x, h)] }, undefined, clock(h));
    expect(headline(v)).not.toBe("Nothing for you to end");
  });
  it("B3 a wrong block time does not hide that the auditor could read the payments as a delegate", async () => {
    // a delegate until the block of p2, by the clock: it could read p1 and p2
    const y = new World();
    const first = (y.block = 140_000_000) + 1; // after the access list was deployed, as on the real chain
    y.tx((z) => z.delegate("holder", "auditor", "T", BigInt(timeOf(first + 3)))).transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2");
    for (let i = 0; i < 20; i++) y.tx(() => {});
    const e = y.block + 3;
    const liar = node("bnbchain", y, e);
    const { getBlockHeader } = liar.rpc;
    // it says that the first block already had the time at which the delegation was over
    liar.rpc = { ...liar.rpc, getBlockHeader: async (n) => ({ ...(await getBlockHeader(n)), timestamp: BigInt(Math.max(Number(n) >= first ? timeOf(first + 3) : 0, timeOf(Number(n)))) }) };
    const logs = totalLogs({ id: 1n, block: y.block, amounts: [H("p1"), H("p2")], from: first, to: y.block - 1 });
    const go = async (p: Provider) => {
      const views = [p, node("sentio", y, e)];
      const view = await load(holder, siteOf(y, y.block), { events: [publicnode(y, e)], views }, undefined, clock(e));
      return (await checkTotal(disclosuresIn(logs)[0]!, { logs, by: "publicnode", saved: y.block }, view, { views, second: [] }))!;
    };
    expect((await go(node("bnbchain", y, e))).warnings.join()).toMatch(/could read 2 of the 2 payments/);
    const r = await go(liar).catch(() => null); // no verdict at all would be right too
    expect(r === null ? "no verdict" : `${r.result}, warnings: ${r.warnings.join()}`).toMatch(/no verdict|could read/);
  });
});

describe("one provider that lies about names", () => {
  it("C1 a token that is not in Zama's list gets no plain COMPLETE because one provider says that it is", async () => {
    const x = new World().transfer("U", "payer", "holder", "u1").transfer("U", "shop", "holder", "u2").tx(() => {});
    const h = x.block + 3;
    const logs = totalLogs({ id: 1n, block: x.block, amounts: [H("u1"), H("u2")], from: 1_001, to: x.block - 1, token: "U" });
    const liar = node("bnbchain", x, h);
    const { call } = liar.rpc;
    const real = A("T").slice(2);
    // in the answer to the question about Zama's list, it writes the fake token in place of the real one
    liar.rpc = { ...liar.rpc, call: async (to, data, b) => ((await call(to, data, b)).replaceAll(real, A("U").slice(2)) as Hex) };
    const views = [liar, node("sentio", x, h)];
    const view = await load(holder, siteOf(x, x.block), { events: [publicnode(x, h)], views }, undefined, clock(h));
    const r = (await checkTotal(disclosuresIn(logs)[0]!, { logs, by: null, saved: x.block }, view, { views, second: [] }))!;
    expect(r.result === "COMPLETE" && r.token === null).toBe(false);
  });
  it("C2 the decimals of a new token are not taken from one provider alone", async () => {
    const x = new World().transfer("T", "payer", "holder", "p1");
    const cut = x.block;
    x.transfer("N", "payer", "holder", "n1").tx(() => {});
    const h = x.block + 1;
    const liar = publicnode(x, h);
    const { call } = liar.rpc;
    liar.rpc = { ...liar.rpc, call: async (to, data, b) => (data.startsWith("0x313ce567") ? encodeFunctionResult({ abi: [{ type: "function", name: "decimals", inputs: [], outputs: [{ type: "uint8" }], stateMutability: "view" }], functionName: "decimals", result: 2 }) : call(to, data, b)) };
    const views = [node("bnbchain", x, h), node("sentio", x, h)];
    const v = await load(holder, siteOf(x, cut), { events: [liar, node("thirdweb", x, h)], views }, undefined, clock(h));
    expect(v.meta.tokens[A("N")]?.decimals).not.toBe(2);
  });
});

describe("one provider alone for a fix", () => {
  it("D1 the provider that gave the receipt may not also confirm that the permission ended", async () => {
    const x = new World().transfer("T", "payer", "holder", "p1").tx((y) => y.operator("T", "holder", "thief", NEVER)).tx(() => {});
    const h = x.block + 3;
    const truth = (name: string): Provider => {
      const n = node(name, x, h);
      n.rpc = { ...n.rpc, nonce: async () => 7, follow: async () => ({ seen: false, receipt: null }) };
      return n;
    };
    const [pn, sentio] = [truth("publicnode"), truth("sentio")];
    const bnbchain = truth("bnbchain");
    let sent = false;
    const { call } = bnbchain.rpc;
    // nothing was mined: only this one provider says so, and only it says that the permission is over
    bnbchain.rpc = {
      ...bnbchain.rpc,
      follow: async () => ({ seen: true, receipt: { ok: true, block: h, from: holder, to: A("T"), logs: [] } }),
      call: async (to, data, b) => (sent ? encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[[true, `0x${"0".repeat(64)}`]]] as never) : call(to, data, b)),
    };
    const view = await load(holder, siteOf(x, x.block), { events: [pn], views: [bnbchain, sentio] }, undefined, clock(h));
    const tools: Tools = {
      signer: { account: async () => holder, chainId: async () => 97, send: async () => ((sent = true), H("tx")) },
      // the same lists as web/app/fix.ts
      read: [pn, bnbchain, sentio],
      confirm: [bnbchain, sentio, pn],
      keep: () => {},
      problem: () => ({ code: null, text: "" }),
    };
    const steps: FixStep[] = [];
    const last = await sendFix(view, view.plan.findings.find((f) => f.call)!, tools, (s) => steps.push(s));
    expect(last.step).not.toBe("ended");
  });
});

describe("a file for another address", () => {
  it("E1 the file of other addresses is damage, and not an address without a history", async () => {
    const x = new World().transfer("T", "payer", "holder", "p1").tx((y) => y.operator("T", "holder", "thief", NEVER)).tx(() => {});
    const h = x.block + 3;
    const site = siteOf(x, x.block);
    const wrong = async (path: string) => site(path === bucketOf(holder) ? bucketOf(A("nobody")) : path);
    const v = await load(holder, wrong, { events: [publicnode(x, h)], views: [node("bnbchain", x, h)] }, undefined, clock(h)).catch((e: { code: string }) => e.code);
    expect(typeof v === "string" ? v : headline(v)).not.toBe("Nothing for you to end");
  });
  it("E2 a packed file whose row numbers repeat is damage, although their count is right", async () => {
    const x = new World().transfer("T", "payer", "holder", "p1").tx((y) => y.operator("T", "holder", "thief", NEVER)).tx(() => {});
    const h = x.block + 3;
    // every step but the first is 0: the same event again and again
    const site = siteOf(x, x.block, (path, v) => (path === bucketOf(holder) ? { ...v, rows: { ...v.rows, [holder]: v.rows[holder].map((s: number, i: number) => (i ? 0 : s)) } } : v));
    const v = await load(holder, site, { events: [publicnode(x, h)], views: [node("bnbchain", x, h)] }, undefined, clock(h)).catch((e: { code: string }) => e.code);
    expect(typeof v === "string" ? v : headline(v)).not.toBe("Nothing for you to end");
  });
});
