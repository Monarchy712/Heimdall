import { encodeAbiParameters, encodeFunctionResult, getAddress, decodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import { load, loadSaved, MAX_GAP, parseAddress, result, type GetJson, type Provider, type View } from "../core/load.js";
import { overview } from "../core/overview.js";
import { toEvent } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import type { SiteIndex } from "../core/site.js";
import { delegationsOf, holderFile, holdersIn, indexHistory } from "../core/slice.js";
import { ACL_ABI, OBSERVER_ABI, REGISTRY_ABI, TOKEN_ABI, TOKEN_ABI_V1 } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex, RawLog, Rpc } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { A, encode, FOREVER, meta, World } from "./world.js";

const NEVER = 2 ** 48 - 1;
const NOW = 1_800_000_000;
const hashOf = (b: number): Hex => `0x${b.toString(16).padStart(64, "0")}`;
const timeOf = (b: number) => NOW - 10_000 + b;
const m = meta(["T", "U", "app"], ["T", "U"]);
const holder = A("holder");

/** The published site, as the data job writes it. */
function site(w: World, cut: number, change: (path: string, v: any) => unknown = (_, v) => v): GetJson {
  const logs = w.events.filter((e) => e.block <= cut).map(encode);
  const events = logs.map(toEvent);
  const x = indexHistory(reduce(events, cut), logs, events, m);
  const asOf = { chainId: 97, block: cut, blockHash: hashOf(cut), timestamp: timeOf(cut), tapeSha256: "a", metaSha256: "b", events: logs.length };
  const acl = CHAIN.acl.toLowerCase();
  const index: SiteIndex = { format: 1, asOf, builtFrom: ["builder"], checked: [], holders: 1, commit: null, anchor: logs.filter((l) => l[4] === acl).slice(-5) };
  const files = new Map<string, unknown>([["index.json", index], ["delegations.json", { block: cut, logs: delegationsOf(x) }], ["tokens.json", { block: cut, tokens: m.tokens }]]);
  for (let i = 0; i < 256; i++) files.set(`names/${i.toString(16).padStart(2, "0")}.json`, { block: cut, holders: {} });
  for (const a of holdersIn(x)) {
    const f = holderFile(x, a, asOf, {});
    (files.get(`names/${a.slice(2, 4)}.json`) as any).holders[a] = f.logs.length;
    files.set(`holders/${a}.json`, f);
  }
  return async (path) => {
    const v = files.get(path);
    return change(path, v === undefined ? null : JSON.parse(JSON.stringify(v)));
  };
}

const raw = (l: SlimLog): RawLog => ({ blockNumber: `0x${l[0].toString(16)}`, transactionIndex: "0x0", logIndex: `0x${l[2].toString(16)}`, transactionHash: l[3], address: l[4], topics: l[5], data: l[6], blockHash: hashOf(l[0]) });
const MULTI = parseAbi(["struct Call { address target; bool allowFailure; bytes callData; }", "struct Result { bool success; bytes returnData; }", "function aggregate3(Call[] calls) payable returns (Result[])"]);
/** A provider that answers from the full history of a world, views included. */
function node(name: string, w: World, head: number, o: { contracts?: number | null; rpc?: Partial<Rpc>; lie?: string } = {}): Provider & { asked: number; names: number } {
  const logs = w.events.map(encode).map(raw);
  const state = reduce(w.events.filter((e) => e.block <= head), head);
  const answer = (to: string, data: Hex): Hex | null => {
    const read = (abi: any) => {
      try {
        return decodeFunctionData({ abi, data }) as { functionName: string; args: any[] };
      } catch {
        return null;
      }
    };
    const low = (x: string) => x.toLowerCase() as Hex;
    const ret = (abi: any, functionName: string, r: unknown) => encodeFunctionResult({ abi, functionName, result: r } as never) as Hex;
    let q = read(ACL_ABI);
    if (q?.functionName === "persistAllowed") return ret(ACL_ABI, q.functionName, o.lie !== "grant" && !!state.grants.get(low(q.args[0]))?.has(low(q.args[1])));
    if (q?.functionName === "isAllowedForDecryption") return ret(ACL_ABI, q.functionName, state.public.has(low(q.args[0])));
    if (q?.functionName === "getUserDecryptionDelegationExpirationDate") return ret(ACL_ABI, q.functionName, [...state.delegations.values()].find((d) => d.delegator === low(q!.args[0]) && d.delegate === low(q!.args[1]) && d.contract === low(q!.args[2]))?.expiry ?? 0n);
    q = read(TOKEN_ABI_V1);
    if (q?.functionName === "isOperator") return ret(TOKEN_ABI_V1, q.functionName, (state.operators.get(`${low(to)}|${low(q.args[0])}|${low(q.args[1])}`)?.until ?? 0) >= timeOf(head));
    q = read(TOKEN_ABI);
    if (q?.functionName === "confidentialBalanceOf") {
      const mine = (state.transfers.get(low(q.args[0])) ?? []).filter((t) => t.token === low(to)).at(-1);
      const g = mine && [...state.handlesOf.get(low(q.args[0]))!].filter((h) => h !== mine.amount && state.grants.get(h)!.get(low(q!.args[0]))!.pos.hash === mine.pos.hash).at(-1);
      return ret(TOKEN_ABI, q.functionName, o.lie === "balance" ? hashOf(1) : (g ?? hashOf(0)));
    }
    q = read(OBSERVER_ABI);
    if (q?.functionName === "observer") return ret(OBSERVER_ABI, q.functionName, getAddress(state.observers.find((x) => x.token === low(to) && x.account === low(q!.args[0]) && !x.to)?.observer ?? A("0")));
    if (read(REGISTRY_ABI)) return ret(REGISTRY_ABI, "getTokenConfidentialTokenPairs", [{ tokenAddress: getAddress(A("USD")), confidentialTokenAddress: getAddress(A("T")), isValid: true }]);
    return null;
  };
  const p: Provider & { asked: number; names: number } = {
    name,
    window: 5_000,
    contracts: o.contracts === undefined ? null : o.contracts,
    lanes: 4,
    asked: 0,
    names: 0,
    rpc: {
      chainId: async () => 97,
      blockNumber: async () => (p.asked++, BigInt(head)),
      getBlockHeader: async (n) => ({ number: n, hash: hashOf(Number(n)), timestamp: BigInt(timeOf(Number(n))) }),
      getCode: async (a) => (m.contracts.includes(a.toLowerCase() as Hex) ? "0x6001" : "0x"),
      getReceipt: async (h) => ({ transactionHash: h, status: "0x1", logs: [] }),
      getLogs: async (f, from, to) => {
        if (f.address && [f.address].flat().length > (p.contracts ?? 1_000)) throw new Error("too many contracts");
        if (!f.address && p.contracts !== null) throw new Error("name a contract");
        return logs.filter((l) => BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= to && (!f.address || [f.address].flat().some((a) => a.toLowerCase() === l.address)) && f.topics.every((t, i) => t === null || [t].flat().some((x) => x.toLowerCase() === l.topics[i]?.toLowerCase())));
      },
      call: async (to, data) => {
        if (data.startsWith("0x95d89b41")) return (p.names++, encodeFunctionResult({ abi: TOKEN_ABI, functionName: "symbol", result: "NEW" }));
        if (data.startsWith("0x313ce567")) return encodeFunctionResult({ abi: TOKEN_ABI, functionName: "decimals", result: 6 });
        const { args } = decodeFunctionData({ abi: MULTI, data });
        const r = args[0].map((c) => answer(c.target, c.callData)).map((x) => ({ success: x !== null, returnData: x ?? ("0x" as Hex) }));
        return encodeAbiParameters([{ type: "tuple[]", components: [{ name: "success", type: "bool" }, { name: "returnData", type: "bytes" }] }], [r]);
      },
      ...o.rpc,
    },
  };
  return p;
}
const clock = (head: number) => () => (timeOf(head) + 3) * 1000;
const failing = (name: string, message = "HTTP request failed. | fetch failed") => node(name, new World(), 0, { rpc: { blockNumber: async () => Promise.reject(new Error(message)), getBlockHeader: async () => Promise.reject(new Error(message)) } });

const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", NEVER)).transfer("U", "holder", "shop", "a2");
const CUT = w.block + 2;
w.block = CUT + 3;
w.tx((x) => x.delegate("holder", "bob", "T", FOREVER)).transfer("T", "payer", "holder", "a3").tx((x) => x.operator("T", "holder", "op", 0)).tx((x) => x.observer("T", "holder", "0", "watcher")).tx((x) => x.allow("holder", "auditor", "a1"));
w.tx((x) => x.delegate("newcomer", "carol", "T", FOREVER).operator("U", "newcomer", "op2", NEVER));
const HEAD = w.block + 4;
const run = (who: string, get = site(w, CUT), events = [node("a", w, HEAD)], views = [node("b", w, HEAD)], show?: (v: View) => void) => load(who, get, { events, views }, show, clock(HEAD));
const truth = (who: string) => exposure(reduce(w.events, HEAD), who, timeOf(HEAD), m);

describe("from an address to a checked result (P5-C1)", () => {
  it.each([["a provider that needs contract names", 1], ["one that takes any contract", null]])("shows the saved history first, then exactly what a full scan shows, with %s", async (_what, contracts) => {
    const steps: View[] = [];
    const v = await run(holder, undefined, [node("a", w, HEAD, { contracts })], undefined, (x) => steps.push(x));
    expect(steps.map((s) => s.phase)).toEqual(["saved", "current", "current"]);
    expect(steps[0]!.map.delegates).toEqual([]); // the delegation came later
    expect({ ...v.map, summary: { ...v.map.summary, mayBeOlder: 0, conclusion: "" } }).toEqual({ ...truth(holder), summary: { ...truth(holder).summary, conclusion: "" } });
    expect(v.check).toMatchObject({ by: "b", block: HEAD, registry: [A("T")] });
    expect(Object.values(v.check!.findings)).toEqual(v.plan.findings.map(() => true));
    expect(v.check!.balances.every((b) => b.same)).toBe(true);
    expect(v.failed).toEqual([]);
  });

  it("gives the report of the command line for the saved part", async () => {
    const s = await loadSaved(holder, site(w, CUT));
    expect(s.report).toMatchObject({ asOf: { block: CUT, tapeSha256: "a" }, holder: getAddress(holder) });
    expect(s.report.summary).toEqual(exposure(reduce(w.events.filter((e) => e.block <= CUT), CUT), holder, timeOf(CUT), m).summary);
  });

  it("a wallet that is missing from the snapshot still shows permissions given since, on any known token", async () => {
    const v = await run(A("newcomer"));
    expect(v.saved.file).toBeNull();
    expect(v.map.delegates.map((d) => d.account)).toEqual([getAddress(A("carol"))]);
    expect(v.map.canMoveLater.map((d) => d.account)).toEqual([getAddress(A("op2"))]);
    expect(overview(v.map, v.plan).headline).toBe("2 permissions you can end now");
  });

  it("knows a token that first appears after the snapshot, and asks only for that one's name", async () => {
    const x = new World();
    x.events = [...w.events];
    x.block = HEAD + 1;
    x.transfer("N", "payer", "holder", "n1").tx((t) => t.operator("N", "holder", "op3", NEVER));
    const head = x.block + 1;
    for (const contracts of [null, 1]) {
      const a = node("a", x, head, { contracts, rpc: { getCode: async (c) => ([...m.contracts, A("N")].includes(c) ? "0x6001" : "0x") } });
      const v = await load(holder, site(w, CUT), { events: [a], views: [] }, undefined, clock(head));
      expect(v.map.canMove).toMatchObject([{ token: "NEW", tokenAddress: getAddress(A("N")), account: getAddress(A("op3")) }]);
      expect(a.names).toBe(1);
    }
  });

  it("an address nobody ever used", async () => {
    const v = await run(A("nobody"));
    expect(overview(v.map, v.plan)).toMatchObject({ canEnd: 0, headline: "Nothing for you to end" });
    expect(v.map.summary.conclusion).toBe("This address has no confidential token history on this chain.");
  });

  it("a contract address is scanned like any other", async () => {
    const v = await run(A("app"));
    expect(v.phase).toBe("current");
  });
});

describe("addresses as people type them", () => {
  const mixed = getAddress(holder);
  it("accepts small, capital and mixed letters, and spaces around", async () => {
    for (const a of [holder, `0x${holder.slice(2).toUpperCase()}`, mixed, `  ${mixed}\n`]) expect(parseAddress(a)).toBe(holder);
  });
  it("finds one wrong letter in a mixed-case address", () => {
    const i = [...mixed].findIndex((c, k) => k > 1 && /[a-zA-Z]/.test(c));
    const wrong = mixed.slice(0, i) + (mixed[i] === mixed[i]!.toUpperCase() ? mixed[i]!.toLowerCase() : mixed[i]!.toUpperCase()) + mixed.slice(i + 1);
    expect(() => parseAddress(wrong)).toThrow(/typing mistake/);
  });
  it.each(["", "0x123", "holder.eth", `${holder}00`, holder.slice(2)])("refuses %j", (x) => {
    expect(() => parseAddress(x)).toThrow(/not an address/);
  });
});

describe("when the saved history cannot be used, nothing is shown", () => {
  const change = (path: RegExp, f: (v: any) => unknown) => site(w, CUT, (p, v) => (path.test(p) ? f(v) : v));
  it.each([
    ["the site does not answer", change(/index/, () => Promise.reject(new Error("offline"))), "no data"],
    ["the list of addresses is missing", change(/names/, () => null), "no data"],
    ["the site is updated all the time", change(/delegations/, (v) => ({ ...v, block: 1 })), "being updated"],
    ["the holder's file is missing although it is listed", change(/holders/, () => null), "being updated"],
    ["the file is another holder's", change(/holders/, (v) => ({ ...v, holder: A("bob") })), "damaged"],
    ["the file lost an event", change(/holders/, (v) => ({ ...v, logs: v.logs.slice(1) })), "damaged"],
    ["there are too many events", change(/names/, (v) => ({ ...v, holders: { [holder]: -43_353 } })), "too large"],
  ])("%s", async (_what, get, code) => {
    await expect(run(holder, get)).rejects.toMatchObject({ code });
  });
  it("loads everything once more if the site changed in between", async () => {
    let first = true;
    const get: GetJson = async (path, again) => {
      const v = (await site(w, CUT)(path)) as any;
      if (path === "tokens.json" && first && !again) return (first = false), { ...v, block: CUT - 1 };
      return v;
    };
    expect((await run(holder, get)).phase).toBe("current");
  });
  it("tells how to scan an address that is too large", async () => {
    await expect(run(holder, change(/names/, (v) => ({ ...v, holders: { [holder]: -43_353 } })))).rejects.toThrow(`43353 events, too many for a web page. It is probably a token or an app, not a treasury. The command line can scan it: npm run heimdall -- scan ${holder}`);
  });
});

describe("when providers fail", () => {
  it("uses the next one, and says so", async () => {
    const v = await run(holder, undefined, [failing("a"), node("c", w, HEAD)], [failing("b", "status 429 rate limit"), node("d", w, HEAD)]);
    expect(v).toMatchObject({ phase: "current", fresh: { by: "c" }, check: { by: "d" }, failed: [{ provider: "a", for: "new events", why: "it did not answer" }, { provider: "b", for: "the check", why: "it is too busy" }] });
  }, 60_000);

  it("shows only the saved history, and says that it is not current, if all of them fail", async () => {
    const v = await run(holder, undefined, [failing("a"), failing("c")]);
    expect(v).toMatchObject({ phase: "stale", fresh: null, check: null, asOf: { block: CUT }, stale: { text: expect.stringMatching(/changes after the saved history are missing/), failed: [{ provider: "a" }, { provider: "c" }] } });
    expect(v.map.canMove).toHaveLength(1);
  });

  it("does not load days of events into the page", async () => {
    const far = CUT + MAX_GAP + 1;
    const v = await load(holder, site(w, CUT), { events: [node("a", w, far)], views: [node("b", w, far)] }, undefined, clock(far));
    expect(v).toMatchObject({ phase: "stale", stale: { text: expect.stringMatching(/more than a day old/) } });
  });

  it.each([
    ["leaves out events that are known to exist", { getLogs: async () => [] }, /does not return events/],
    ["follows another chain", { getBlockHeader: async (n: bigint) => ({ number: n, hash: hashOf(7), timestamp: BigInt(timeOf(HEAD)) }) }, /another block/],
    ["stopped an hour ago", { getBlockHeader: async (n: bigint) => ({ number: n, hash: hashOf(Number(n)), timestamp: BigInt(timeOf(HEAD) - 3_600) }) }, /60 minutes old/],
  ])("does not believe a provider that %s", async (_what, rpc, reason) => {
    const v = await run(holder, undefined, [node("bad", w, HEAD, { rpc }), node("c", w, HEAD)]);
    expect(v).toMatchObject({ phase: "current", fresh: { by: "c" }, failed: [{ provider: "bad", why: expect.stringMatching(reason) }] });
  });

  it("never lets the builder of the history, or the source of the new events, check the findings", async () => {
    const [builder, same] = [node("builder", w, HEAD), node("a", w, HEAD)];
    const v = await run(holder, undefined, undefined, [builder, same]);
    expect(v).toMatchObject({ phase: "current", check: null });
    expect([builder.asked, same.asked]).toEqual([0, 0]);
  });
});

describe("the check of what is on screen", () => {
  it("names a finding that the chain does not confirm", async () => {
    const v = await run(holder, undefined, undefined, [node("b", w, HEAD, { lie: "grant" })]);
    const past = v.plan.findings.filter((f) => f.can === "read past");
    expect(past.length).toBeGreaterThan(0);
    for (const f of v.plan.findings) expect(v.check!.findings[f.id]).toBe(f.can !== "read past");
  });
  it("sees that a payment is missing, because the balance is another one", async () => {
    const v = await run(holder, undefined, undefined, [node("b", w, HEAD, { lie: "balance" })]);
    expect(v.check!.balances).toEqual([{ token: A("T"), symbol: "T", same: false }, { token: A("U"), symbol: "U", same: false }]);
  });
});

it("the overview changes at once with the events of the holder's own transaction (P5-D3)", async () => {
  const v = await run(holder);
  expect(overview(v.map, v.plan).canEnd).toBe(2);
  const later = new World();
  later.block = HEAD + 1;
  const e = { kind: "revoke", block: HEAD + 2, tx: 0, log: 0, hash: hashOf(HEAD + 2), delegator: holder, delegate: A("bob"), contract: A("T"), counter: 2n, oldExpiry: FOREVER } as const;
  const after = result(v.saved, v.fresh, { logs: [encode(e)], block: HEAD + 2, timestamp: timeOf(HEAD + 2) });
  expect(after.map.delegates).toEqual([]);
  expect(after.asOf.block).toBe(HEAD + 2);
  expect(overview(after.map, after.plan).headline).toBe("1 permission you can end now");
});

describe("the groups of the overview (P5-C3)", () => {
  it("lists an account with a standing permission there, and not under past amounts", async () => {
    const x = new World().transfer("T", "payer", "holder", "a1").tx((t) => t.delegate("holder", "bob", "T", FOREVER).allow("holder", "bob", "a1").allow("holder", "auditor", "a1"));
    const e = exposure(reduce(x.events), holder, NOW, m);
    const { fixPlan } = await import("../core/fix.js");
    const o = overview(e, fixPlan(e));
    expect(o.readNew).toMatchObject([{ account: getAddress(A("bob")), canEnd: 1, alsoPast: { can: "read past" } }]);
    expect(o.readPast.map((r) => r.account)).toEqual([getAddress(A("auditor"))]);
    expect(o).toMatchObject({ headline: "1 permission you can end now", detail: "1 account keeps past amounts for good." });
  });
  it("says that nothing is left when only past access remains", async () => {
    const x = new World().transfer("T", "payer", "holder", "a1").tx((t) => t.allow("holder", "auditor", "a1"));
    const e = exposure(reduce(x.events), holder, NOW, m);
    const { fixPlan } = await import("../core/fix.js");
    expect(overview(e, fixPlan(e)).headline).toBe("Nothing left for you to end");
  });
});
