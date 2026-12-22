import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, keccak256, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import type { Scope } from "../core/calls.js";
import { choose, type Wanted } from "../core/choose.js";
import { low } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { fixPlan, type Finding } from "../core/fix.js";
import { labelProblem, readDisclosure } from "../core/disclosure.js";
import type { View } from "../core/load.js";
import { afterPractice } from "../core/practice.js";
import { reduce } from "../core/reducer.js";
import { follow, sendFix, type FixStep, type Pending, type Step, type Tools } from "../core/send.js";
import { DISCLOSE_WITH, sendTotal, type TotalStep } from "../core/total.js";
import { ACL_ABI, DISCLOSURE_ABI } from "../lib/abi.js";
import type { SlimLog } from "../lib/slim.js";
import type { Followed, Hex, RawLog, Rpc } from "../lib/rpc.js";
import { raw } from "./mocksite.js";
import { A, FOREVER, H, meta, World } from "./world.js";

const TX: Hex = `0x${"ab".repeat(32)}`;
const FASTER: Hex = `0x${"cd".repeat(32)}`;
const holder = A("holder");
const NEVER = 2 ** 48 - 1;
const NOW = 1_800_000_000;
const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.delegate("holder", "bob", "T", FOREVER));
const state = reduce(w.events);
const map = exposure(state, holder, NOW, meta(["T"]));
const plan = fixPlan(map);
const viewBy = (by: string | null) => ({ phase: "current", map, plan, state, asOf: { block: 1_100, timestamp: NOW }, fresh: by && { by }, saved: { index: { builtFrom: ["builder"] } } }) as unknown as View;
const finding = plan.findings.find((f) => f.call)!;
const answers = (xs: Hex[]) => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [xs.map((x) => [true, x])] as never);
const expiry = (e: bigint) => answers([encodeAbiParameters([{ type: "uint64" }], [e])]);

/** A chain whose permission is over from `endedAt` seconds after the wallet has sent. */
function setup(o: { follow?: (s: number, h: Hex) => Followed; nonce?: (s: number) => number; over?: (s: number) => boolean; read?: Partial<Rpc>; confirm?: Tools["confirm"] } = {}) {
  let clock = 1_000_000;
  let sent = false;
  const s = () => (clock - 1_000_000) / 1000;
  const steps: Step[] = [];
  const rpc = {
    blockNumber: async () => 2_000n,
    getBlockHeader: async () => ({ timestamp: BigInt(NOW + 500) }),
    getLogs: async () => [],
    nonce: async () => (sent ? (o.nonce?.(s()) ?? 7) : 7),
    follow: async (h: Hex) => o.follow?.(s(), h) ?? { seen: true, receipt: s() >= 2 ? { ok: true, block: 1_990, from: holder, to: finding.call!.to, logs: [] } : null },
    call: async () => expiry(sent && (o.over?.(s()) ?? true) ? 0n : FOREVER),
  } as unknown as Rpc;
  const t: Tools = {
    signer: { account: async () => getAddress(holder), chainId: async () => 97, send: async () => ((sent = true), TX) },
    read: [{ name: "a", rpc: { ...rpc, ...o.read } }],
    confirm: o.confirm ?? [{ name: "other", rpc }],
    keep: () => {},
    problem: (e) => ({ code: null, text: String((e as Error).message) }),
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
  };
  return { t, rpc, steps, on: (x: FixStep) => void steps.push(x as Step) };
}

describe("AUDIT 1: a total that was sped up in the wallet", () => {
  const three = ["p1", "p2", "p3"].map(H);
  const scope: Scope = { auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_003, label: "Q4" };
  const SD = low(DISCLOSE_WITH);
  const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
  const events = (hash: Hex, auditor = A("auditor")): RawLog[] => {
    const topics = (eventName: "Opened" | "Added" | "Closed") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id: 7n, holder, auditor } } as never) as Hex[];
    return [
      raw([1_990, 0, 50, hash, SD, topics("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A("T"), 0, 1_001n, 1_003n, stringToHex("Q4", { size: 32 })])]),
      raw([1_990, 0, 51, hash, SD, topics("Added"), t(["bytes32[]"], [three])]),
      raw([1_990, 0, 52, hash, SD, topics("Closed"), t(["bytes32", "uint256"], [H("total"), 3n])]),
    ];
  };
  const go = async (o: { follow: (h: Hex, sent: boolean) => Followed; auditor?: Hex }) => {
    let clock = 1_000_000;
    let sent = false;
    const steps: TotalStep[] = [];
    const rpc = {
      blockNumber: async () => 2_000n,
      getBlockHeader: async () => ({ timestamp: BigInt(NOW + 500) }),
      nonce: async () => (sent ? 8 : 7),
      simulate: async () => null,
      follow: async (h: Hex) => o.follow(h, sent),
      // The contract's own event is on the chain, in the transaction that replaced the first one.
      getLogs: async (f: { topics: (Hex | Hex[] | null)[] }) => (sent ? events(FASTER, o.auditor).filter((l) => [f.topics[0]].flat().includes(l.topics[0]!)) : []),
      call: async () => answers(three.map(() => encodeFunctionResult({ abi: ACL_ABI, functionName: "persistAllowed", result: true } as never))),
    } as unknown as Rpc;
    const tools: Tools = { signer: { account: async () => getAddress(holder), chainId: async () => 97, send: async () => ((sent = true), TX) }, read: [{ name: "a", rpc }], confirm: [{ name: "other", rpc }], keep: () => {}, problem: () => ({ code: null, text: "" }), now: () => clock, sleep: async (ms) => void (clock += ms) };
    return { r: await sendTotal(scope, holder, three, tools, (s) => steps.push(s)), steps };
  };
  it("is not called replaced (the page then says: Nothing was disclosed)", async () => {
    const { r, steps } = await go({ follow: (h) => (h === FASTER ? { seen: true, receipt: { ok: true, block: 1_990, from: holder, to: SD, logs: events(FASTER) } } : { seen: false, receipt: null }) });
    expect(r).toMatchObject({ part: "done", id: "7", tx: FASTER });
    // Not even for a moment: the page says "Nothing was disclosed" at that step.
    expect(steps.filter((s) => s.part !== "done" && s.step.step === "replaced")).toEqual([]);
  });
  it("cancelled in the wallet: it says what it found, and never that nothing was disclosed", async () => {
    const other = await go({ auditor: A("thief"), follow: () => ({ seen: false, receipt: null }) }); // the only total since then is another one
    expect(other.r).toMatchObject({ part: 1, step: { step: "unclear", block: null, why: expect.stringMatching(/found no total from you.*earlier totals before you try again/) } });
  });
  it("AUDIT 9: a total for another auditor than the one on the screen is not reported as done", async () => {
    const out = await go({ auditor: A("thief"), follow: () => ({ seen: true, receipt: { ok: true, block: 1_990, from: holder, to: SD, logs: events(TX, A("thief")) } }) }).then((x) => x.r.part, () => "refused");
    expect(out).not.toBe("done");
  });
});

describe("AUDIT 9b: the wallet sent something else to the disclosure contract", () => {
  it("ends with a reason, and does not throw while the page still shows 'now'", async () => {
    const x = setup({ follow: () => ({ seen: true, receipt: { ok: true, block: 1_990, from: holder, to: low(DISCLOSE_WITH), logs: [] } }) });
    const two = ["p1", "p2"].map(H);
    const rpc = { ...x.rpc, simulate: async () => null, call: async () => answers(two.map(() => encodeFunctionResult({ abi: ACL_ABI, functionName: "persistAllowed", result: true } as never))) } as Rpc;
    const r = sendTotal({ auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_003, label: "" }, holder, two, { ...x.t, read: [{ name: "a", rpc }] }, () => {});
    await expect(r).resolves.toBeDefined();
  });
});
describe("a practice permission that the wallet replaced", () => {
  const replaced = { step: "replaced" as const, tx: TX };
  const chain = (call: Rpc["call"]) => ({ read: [{ name: "a", rpc: { blockNumber: async () => 2_000n, getBlockHeader: async () => ({ timestamp: 1n }), call } as unknown as Rpc }] });
  const is = (x: boolean) => chain(async () => answers([encodeAbiParameters([{ type: "bool" }], [x])]));
  it("asks the chain whether it was given", async () => {
    expect(await afterPractice(replaced, holder, is(true), () => {})).toMatchObject({ step: "unclear", why: expect.stringMatching(/the permission is given/) });
    expect(await afterPractice(replaced, holder, is(false), () => {})).toBe(replaced);
    expect(await afterPractice(replaced, holder, chain(async () => Promise.reject(new Error("HTTP 429"))), () => {})).toMatchObject({ step: "unclear", why: expect.stringMatching(/no provider could tell us/) });
  });
});
describe("AUDIT 2: the number of a transaction is a guess", () => {
  it("a transaction that the provider still sees is not called replaced", async () => {
    // While the wallet's window was open, the person sent something else. Ours got number 8, not 7, and still waits.
    const x = setup({ nonce: (s) => (s >= 1 ? 8 : 7), over: (s) => s >= 30, follow: (s) => ({ seen: true, receipt: s >= 30 ? { ok: true, block: 1_990, from: holder, to: finding.call!.to, logs: [] } : null }) });
    expect((await sendFix(viewBy(null), finding, x.t, x.on)).step).toBe("ended");
  });
});

describe("AUDIT 3: who confirms that a permission is over", () => {
  it("not the provider that supplied the newest part of the history", async () => {
    const x = setup();
    const r = await sendFix(viewBy("other"), finding, x.t, x.on);
    expect(r).toMatchObject({ step: "not confirmed" });
  });
  it("replaced, and nobody independent answers: that is not known, and not 'still there'", async () => {
    const x = setup({ follow: () => ({ seen: false, receipt: null }), nonce: (s) => (s >= 1 ? 8 : 7) });
    const silent = { ...x.rpc, blockNumber: async () => Promise.reject(new Error("rate limit")) } as Rpc;
    expect(await sendFix(viewBy(null), finding, { ...x.t, confirm: [{ name: "other", rpc: silent }] }, x.on)).toMatchObject({ step: "not confirmed" });
  });
  it("replaced, and the block is not known: an old state is no proof that it ended", async () => {
    const x = setup({ over: () => false, follow: () => ({ seen: false, receipt: null }), nonce: (s) => (s >= 1 ? 8 : 7) });
    // the permission was given in block 1002; this provider is at block 1001 and does not know it yet
    const behind = { ...x.rpc, blockNumber: async () => 1_001n, call: async () => expiry(0n) } as Rpc;
    let asked = 0;
    const read = { ...x.rpc, blockNumber: async () => (asked++ < 1 ? 2_000n : Promise.reject(new Error("too busy"))) } as Rpc;
    const r = await sendFix(viewBy(null), finding, { ...x.t, read: [{ name: "a", rpc: read }], confirm: [{ name: "behind", rpc: behind }] }, x.on);
    expect(r.step).not.toBe("ended");
  }, 30_000);
});

describe("AUDIT 4: dropped", () => {
  it("says that no provider has seen it only if the providers were asked", async () => {
    const x = setup();
    const p: Pending = { holder, tx: TX, nonce: 7, at: 1_000_000, call: finding.call!, finding: null, ask: null };
    let clock = 1_000_000;
    const down = { ...x.rpc, follow: async () => (clock < 1_200_000 ? Promise.reject(new Error("HTTP 429")) : { seen: true, receipt: { ok: true, block: 1_990, from: holder, to: null, logs: [] } }) } as unknown as Rpc;
    const noPool = { ...x.rpc, follow: async () => ({ seen: false, receipt: null }) } as unknown as Rpc;
    const r = await follow(p, { read: [{ name: "publicnode", rpc: down }, { name: "sentio", rpc: noPool }], confirm: [], keep: () => {}, now: () => clock, sleep: async (ms) => void (clock += ms) }, () => {});
    expect(r.step).not.toBe("dropped");
  });
});

const NOWT = 1_800_000_000;
const want = (o: Partial<Wanted> = {}): Wanted => ({ holder, auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_100, ...o });
const pick = (x: World, o: Partial<Wanted> = {}, m = meta(["T", "F"], ["T", "F"])) => choose(reduce(x.events), want(o), NOWT, m);
describe("AUDIT 5: a hostile token names real payments", () => {
  it("a payment of another token is never in a total", () => {
    const x = new World()
      .transfer("T", "payer", "holder", "p1") // a real payment in the real token
      .tx((y) => y.allow("mallory", "holder", "z")) // a value that mallory knows
      .tx((y) => y.transferEvent("F", "mallory", "holder", "p1").transferEvent("F", "mallory", "holder", "z")); // two events of mallory's own contract
    const r = pick(x, { token: A("F") });
    expect(r.problem).not.toBeNull();
  });
});
describe("AUDIT 6: public balances", () => {
  it("a payment between two public balances is known to everybody", () => {
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("T", "payer", "holder", "p2").transfer("T", "payer", "holder", "p3").tx((y) => y.open("holder", "holder:p1")).tx((y) => y.open("holder", "holder:p2"));
    // The same two balances, opened to the auditor alone, are found. Opened to everyone, they are not.
    const alone = new World().transfer("T", "payer", "holder", "p1").transfer("T", "payer", "holder", "p2").transfer("T", "payer", "holder", "p3").tx((y) => y.allow("holder", "auditor", "holder:p1")).tx((y) => y.allow("holder", "auditor", "holder:p2"));
    expect(pick(alone).problem).toMatchObject({ code: "known" });
    expect(pick(x).problem).toMatchObject({ code: "known" });
  });
});
describe("AUDIT 6b: the total and two balances give away a payment that is not in the total", () => {
  it("an outgoing payment between the two balances", () => {
    // blocks: p0 1001, p1 1002, p2 1003, q (out) 1004. The auditor reads the balances after p0 and after q: their
    // difference is p1 + p2 - q. The total p1 + p2 then gives q.
    const x = new World().transfer("T", "payer", "holder", "p0").transfer("T", "payer", "holder", "p1").transfer("T", "payer", "holder", "p2").transfer("T", "holder", "shop", "q").tx((y) => y.allow("holder", "auditor", "holder:p0")).tx((y) => y.allow("holder", "auditor", "holder:q"));
    expect(pick(x, { from: 1_002, to: 1_003 }).problem).not.toBeNull();
  });
});
describe("AUDIT 7: the number of a finding", () => {
  it("two different permissions never share one, also if somebody tries", () => {
    // It had 32 bits once. A birthday search over token addresses with the same operator took about 80,000 tries.
    const seen = new Map<string, Hex>();
    let hit: [Hex, Hex] | null = null;
    for (let i = 1; i < 400_000 && !hit; i++) {
      const token = `0x11${i.toString(16).padStart(38, "0")}` as Hex;
      const id = idOf(token);
      const other = seen.get(id);
      if (other) hit = [other, token];
      seen.set(id, token);
    }
    const [one, two] = hit!;
    const x = new World().transfer(one, "payer", "holder", "p1").transfer(two, "payer", "holder", "p2").tx((y) => y.operator(one, "holder", "bot", NEVER)).tx((y) => y.operator(two, "holder", "bot", NEVER));
    const f: Finding[] = fixPlan(exposure(reduce(x.events), holder, NOW, { contracts: [one, two], tokens: { [one]: { symbol: "cUSDC", decimals: 6 }, [two]: { symbol: "cUSDC", decimals: 6 } } })).findings.filter((y) => y.call);
    expect(f).toHaveLength(2);
    // The page and the command line take the first finding with the number, whatever was clicked.
    expect(f[0]!.id.slice(0, 8)).toBe(f[1]!.id.slice(0, 8));
    expect(f.find((y) => y.id === f[1]!.id)!.call!.to).toBe(f[1]!.call!.to);
  });
});
describe("AUDIT 8: two tokens with one name", () => {
  it("the sentence that the holder confirms says which token is meant", () => {
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("F", "payer", "holder", "p2").tx((y) => y.operator("T", "holder", "bot", NEVER)).tx((y) => y.operator("F", "holder", "bot", NEVER));
    const f = fixPlan(exposure(reduce(x.events), holder, NOW, { contracts: [A("T"), A("F")], tokens: { [A("T")]: { symbol: "cUSDCMock", decimals: 6 }, [A("F")]: { symbol: "cUSDCMock", decimals: 6 } } })).findings.filter((y) => y.call);
    expect(new Set(f.map((y) => y.call!.to)).size).toBe(2);
    expect(new Set(f.map((y) => [y.call!.text, y.what, y.short, ...y.helps].join())).size).toBe(2);
  });
});
const idOf = (token: Hex) => keccak256(stringToHex(`${getAddress(holder)}|operator|${getAddress(token)}|${getAddress(A("bot"))}`.toLowerCase())).slice(2, 10);

describe("AUDIT 10: the auditor's address", () => {
  it("the empty address is refused before the holder gives anything away for good", () => {
    const x = new World().transfer("T", "payer", "holder", "p1").transfer("T", "payer", "holder", "p2");
    expect(pick(x, { auditor: A("0") }).problem).not.toBeNull();
  });
});
describe("AUDIT 11: between the two parts of a total", () => {
  it("waits until the provider has seen part 1, as ADR-016 says", async () => {
    const three = ["p1", "p2", "p3"].map(H);
    let clock = 1_000_000;
    let mined = 0;
    const SD = low(DISCLOSE_WITH);
    const topics = (eventName: "Opened" | "Added" | "Closed") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id: 7n, holder, auditor: A("auditor") } } as never) as Hex[];
    const data = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
    const total = [
      raw([1_992, 0, 1, FASTER, SD, topics("Opened"), data(["address", "uint8", "uint256", "uint256", "bytes32"], [A("T"), 0, 1_001n, 1_003n, H("0")])]),
      raw([1_992, 0, 2, FASTER, SD, topics("Added"), data(["bytes32[]"], [three])]),
      raw([1_992, 0, 3, FASTER, SD, topics("Closed"), data(["bytes32", "uint256"], [H("total"), 3n])]),
    ];
    const rpc = {
      blockNumber: async () => 2_000n,
      getBlockHeader: async () => ({ timestamp: BigInt(NOW + 500) }),
      nonce: async () => 7 + mined,
      // One machine behind this address answers from the block before part 1 for two more seconds.
      simulate: async () => (clock < 1_002_000 ? ("0x" as Hex) : null),
      follow: async () => ({ seen: true, receipt: { ok: true, block: 1_990 + mined, from: holder, to: SD, logs: mined === 2 ? total : [] } }),
      call: async () => answers(three.map(() => encodeFunctionResult({ abi: ACL_ABI, functionName: "persistAllowed", result: false } as never))),
    } as unknown as Rpc;
    const tools: Tools = { signer: { account: async () => getAddress(holder), chainId: async () => 97, send: async () => (mined++, mined === 1 ? TX : FASTER) }, read: [{ name: "a", rpc }], confirm: [], keep: () => {}, problem: () => ({ code: null, text: "" }), now: () => clock, sleep: async (ms) => void (clock += ms) };
    const r = await sendTotal({ auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_003, label: "" }, holder, three, tools, () => {});
    expect(r).toMatchObject({ part: "done" });
  });
});
describe("AUDIT 12: the public label", () => {
  it("the auditor sees what the holder wrote, or the form refuses it", () => {
    const shown = (label: string) => readDisclosure([[1_990, 0, 1, TX, low(DISCLOSE_WITH), encodeEventTopics({ abi: DISCLOSURE_ABI, eventName: "Opened", args: { id: 1n, holder, auditor: A("auditor") } } as never), encodeAbiParameters(["address", "uint8", "uint256", "uint256", "bytes32"].map((type) => ({ type })), [A("T"), 0, 1n, 2n, stringToHex(label, { size: 32 })] as never)] as unknown as SlimLog], DISCLOSE_WITH, 1n)!.label;
    for (const label of ["Café März", "Q4 income", "", "x".repeat(32), "tab\there", "\u202egnp.exe"]) expect(labelProblem(label) !== null || shown(label) === label).toBe(true);
    expect(labelProblem("Q4 income (net), 10%")).toBeNull();
    expect(labelProblem("Café März")).toMatch(/letters A to Z/);
    expect(labelProblem("x".repeat(33))).toMatch(/too long/);
  });
});
