import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi, toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import { verifyWith, type Providers } from "../commands/verify.js";
import { toEvent } from "../core/events.js";
import { chainView } from "../lib/chainview.js";
import { CHAIN } from "../lib/chains.js";
import { toAsk } from "../lib/meta.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { mockView, timeOf } from "./mockview.js";
import { A, encode, meta, tapeOf, World } from "./world.js";

const M = parseAbi(["struct Call { address target; bool allowFailure; bytes callData; }", "struct Result { bool success; bytes returnData; }", "function aggregate3(Call[] calls) payable returns (Result[])"]);
const NEVER = 2 ** 48 - 1;
/** The real chainView over a node that runs Multicall3. `strange` answers for the attacker's contract, everything else is a normal token. */
function view(w: World, contracts: string[], strange: Record<string, { success: boolean; returnData: Hex }>) {
  const truth = w.events.map(encode).map(toEvent);
  const honest = mockView(truth, contracts.map(A));
  const rpc = {
    call: async (_to: Hex, data: Hex, block: bigint) => {
      const { args } = decodeFunctionData({ abi: M, data });
      const out = [];
      for (const c of args[0] as readonly { target: Hex; callData: Hex }[]) {
        const s = strange[`${c.target.toLowerCase()}|${c.callData.slice(0, 10)}`];
        if (s) { out.push(s); continue; }
        const word = (i: number): Hex => `0x${c.callData.slice(10 + 64 * i + 24, 10 + 64 * (i + 1))}`;
        if (c.callData.startsWith(toFunctionSelector("function isOperator(address,address)"))) out.push({ success: true, returnData: encodeAbiParameters([{ type: "bool" }], [(await honest.operator(Number(block), [{ token: c.target.toLowerCase() as Hex, holder: word(0), operator: word(1), layout: 1 }]))[0]!.active]) });
        else if (c.callData.startsWith(toFunctionSelector("function confidentialBalanceOf(address)"))) out.push({ success: true, returnData: (await honest.balance(Number(block), [{ token: c.target.toLowerCase() as Hex, holder: word(0) }]))[0]! });
        else throw new Error("not needed");
      }
      return encodeFunctionResult({ abi: M, functionName: "aggregate3", result: out });
    },
  } as unknown as Rpc;
  const real = chainView(rpc);
  return { ...honest, operator: real.operator, balance: real.balance };
}
async function run(w: World, contracts: string[], strange: Record<string, { success: boolean; returnData: Hex }>) {
  const m = meta(contracts, contracts);
  const truth = w.events.map(encode);
  const LIVE = w.block + 2;
  const inRange = (a: number, b: number) => truth.filter((l) => l[0] >= a && l[0] <= b);
  const p: Providers = {
    states: ["sentio", "thirdweb"].map((name) => ({ name, independent: true, view: view(w, contracts, strange) })),
    since: async () => ({ block: LIVE, hash: `0x${LIVE.toString(16).padStart(64, "0")}`, timestamp: timeOf(LIVE), logs: [], meta: m }),
    logs: { name: "other", acl: async (a, b) => ({ logs: inRange(a, b).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }), tokens: async (t, a, b) => ({ logs: inRange(a, b).filter((l) => t.includes(l[4])), calls: 1 }) },
    receipts: [{ name: "other", independent: true, of: async (hs) => truth.filter((l) => hs.includes(l[3])), blocks: async (bs) => truth.filter((l) => bs.includes(l[0])) }],
  };
  return verifyWith(A("holder"), tapeOf(truth, w.block, m), p, { checkpoints: 2, sampleBlocks: 4 }).then((r) => `${r.verdict}: ${r.conclusion}`, (e: Error) => `threw: ${e.message.split("\n")[0]}`);
}
const isOperator = toFunctionSelector("function isOperator(address,address)");
const balanceOf = toFunctionSelector("function confidentialBalanceOf(address)");

describe("one event of a stranger's contract", { timeout: 120_000 }, () => {
  it("control: a normal token gives PASS", async () => {
    expect(await run(new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("evil", "holder", "op", NEVER)), ["T", "evil"], {})).toMatch(/^PASS/);
  });
  it("control: a contract that reverts is named, and does not stop verify", async () => {
    const r = await run(new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("evil", "holder", "op", NEVER)), ["T", "evil"], { [`${A("evil")}|${isOperator}`]: { success: false, returnData: "0x" } });
    expect(r).toMatch(/^PASS.*does not answer when asked/);
  });
  it("isOperator answers 2: verify still gives a verdict for everybody else's data", async () => {
    const r = await run(new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("evil", "holder", "op", NEVER)), ["T", "evil"], { [`${A("evil")}|${isOperator}`]: { success: true, returnData: `0x${"2".padStart(64, "0")}` } });
    expect(r).toMatch(/^(PASS|INCOMPLETE|FAIL)/);
  });
  it("a contract without confidentialBalanceOf that sent a look-alike payment: a verdict, as for a token that does not answer isOperator", async () => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.allow("evil", "holder", "junk").transferEvent("evil", "evil", "holder", "junk"));
    const r = await run(w, ["T", "evil"], { [`${A("evil")}|${balanceOf}`]: { success: false, returnData: "0x" } });
    expect(r).toMatch(/^(PASS|INCOMPLETE|FAIL)/);
  });
});

const m0 = meta(["T", "app", "payer"], ["T", "F"]);
async function verdict(w: World, m = m0, change: (p: Providers) => Providers = (p) => p) {
  const truth = w.events.map(encode);
  const LIVE = w.block + 2;
  const inRange = (a: number, b: number) => truth.filter((l) => l[0] >= a && l[0] <= b);
  const p: Providers = {
    states: [{ name: "other", independent: true, view: mockView(truth.map(toEvent), m.contracts) }],
    since: async () => ({ block: LIVE, hash: `0x${LIVE.toString(16).padStart(64, "0")}`, timestamp: timeOf(LIVE), logs: [], meta: m }),
    logs: { name: "other", acl: async (a, b) => ({ logs: inRange(a, b).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }), tokens: async (t, a, b) => ({ logs: inRange(a, b).filter((l) => t.includes(l[4])), calls: 1 }) },
    receipts: [{ name: "other", independent: true, of: async (hs) => truth.filter((l) => hs.includes(l[3])), blocks: async (bs) => truth.filter((l) => bs.includes(l[0])) }],
  };
  return verifyWith(A("holder"), tapeOf(truth, w.block, m), change(p), { checkpoints: 4, sampleBlocks: 4 });
}


describe("self operator", () => {
  it("setOperator(self, ...) on the older token does not make verify fail", async () => {
    // ERC7984.isOperator: holder == spender || block.timestamp <= until
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "holder", 5));
    const r = await verdict(w, m0, (p) => ({ ...p, states: p.states.map((s) => ({ ...s, view: { ...s.view, operator: async (b, q) => (await s.view.operator(b, q)).map((x, i) => (q[i]!.holder === q[i]!.operator ? { active: true, limit: null } : x)) } })) }));
    expect(r.verdict).toBe("PASS");
  });
});

describe("providers", () => {
  it("state providers that all stop answering: INCOMPLETE, not an exception with exit code 2", async () => {
    const w = new World().transfer("T", "payer", "holder", "a1").transfer("T", "payer", "holder", "a2");
    const r = await verdict(w, m0, (p) => ({ ...p, states: p.states.map((s) => ({ ...s, view: { ...s.view, matrix: async () => Promise.reject(new Error("HTTP request failed. Status: 429")) } })) })).catch((e: Error) => ({ verdict: `threw ${e.constructor.name}: ${e.message}` }));
    expect(r.verdict).toBe("INCOMPLETE");
  });
});


/** A smart wallet that was paid before it was deployed gets its code after the saved history ends. `eventsSince` then lists it as a contract. */
it("an address that gets code after the tape does not turn a complete history into FAIL", async () => {
  const w = new World().transfer("T", "payer", "holder", "a1").transfer("T", "payer", "holder", "a2");
  const truth = w.events.map(encode);
  const old = meta(["T"]);
  expect(toAsk(truth, old)).toContain(A("holder")); // commands/tape.ts asks about it again at the live block
  const now = { ...old, contracts: [...old.contracts, A("holder")] };
  const LIVE = w.block + 100;
  const inRange = (a: number, b: number) => truth.filter((l) => l[0] >= a && l[0] <= b);
  const view = mockView(truth.map(toEvent), []);
  const p: Providers = {
    states: [{ name: "other", independent: true, view: { ...view, isContract: async (b, as) => as.map((a) => a === A("T") || (a === A("holder") && b > w.block)) } }],
    since: async () => ({ block: LIVE, hash: `0x${LIVE.toString(16).padStart(64, "0")}`, timestamp: timeOf(LIVE), logs: [], meta: now }),
    logs: { name: "other", acl: async (a, b) => ({ logs: inRange(a, b).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }), tokens: async (t, a, b) => ({ logs: inRange(a, b).filter((l) => t.includes(l[4])), calls: 1 }) },
    receipts: [{ name: "other", independent: true, of: async (hs) => truth.filter((l) => hs.includes(l[3])), blocks: async (bs) => truth.filter((l) => bs.includes(l[0])) }],
  };
  const r = await verifyWith(A("holder"), tapeOf(truth, w.block, old), p, { checkpoints: 4, sampleBlocks: 4 });
  expect(r.verdict, r.conclusion).toBe("PASS");
});
