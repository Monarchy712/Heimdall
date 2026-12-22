import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, toFunctionSelector } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { checkSite, writeSite } from "../commands/site.js";
import { verifyWith, type Providers } from "../commands/verify.js";
import { toEvent, type Ev } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { fixPlan } from "../core/fix.js";
import { lateValues, mayBeOlder } from "../core/fresh.js";
import { loadSaved } from "../core/load.js";
import { reduce } from "../core/reducer.js";
import { scanReport, type Basis } from "../core/report.js";
import { bucketOf, MAX_EVENTS, siteFiles, type Bucket } from "../core/site.js";
import { delegationsOf, holderFile, holderRows, indexHistory, mergeLogs } from "../core/slice.js";
import { appendSegment } from "../core/tape.js";
import { COVERS } from "../core/verify.js";
import { TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";
import { mockView, timeOf } from "./mockview.js";
import { A, encode, FOREVER, H, meta, tapeOf, World } from "./world.js";

const NOW = 2_000_000_000;
const NEVER = 2 ** 48 - 1;
const up = (n: string) => getAddress(A(n));
const m0 = meta(["T", "app", "engine", "fake"], ["T", "fake"]);
const map = (w: World, m = m0) => exposure(reduce(w.events), A("holder"), NOW, m);
const asOf = (block: number): Basis => ({ chainId: 97, block, blockHash: "0x1", timestamp: NOW, tapeSha256: "x", metaSha256: "x", events: 1 });
const index = (logs: SlimLog[], m = m0) => { const e = logs.map(toEvent); return indexHistory(reduce(e), logs, e, m); };
const nth = (i: number, first = "0") => `0x${first}${i.toString(16).padStart(39, "0")}`;
const word = (a: string): Hex => `0x${A(a).slice(2).padStart(64, "0")}`;
const root = mkdtempSync(join(tmpdir(), "heimdall-audit-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** What the hourly job does with a history: write the site, read it back, compare 1 report in 25 with the whole history. */
function job(name: string, w: World, m = m0, change: (l: SlimLog) => SlimLog = (l) => l) {
  const pinned = { block: w.block + 1, hash: `0x${"1".repeat(64)}` as Hex, timestamp: NOW };
  const tape = appendSegment(null, w.events.map(encode).map(change), pinned, m, "builder", join(root, name));
  writeSite({ tape, checked: [], disclosures: { block: 0, logs: [] } }, join(root, `${name}-site`), { labels: {} });
  return checkSite(join(root, `${name}-site`), null);
}
const newWorld = () => Object.assign(new World(), { block: Number(CHAIN.aclDeployBlock) });
/** `verify` with one honest, independent provider that answers everything. */
async function verdict(w: World, m = m0) {
  const truth = w.events.map(encode);
  const LIVE = w.block + 2;
  const inRange = (a: number, b: number) => truth.filter((l) => l[0] >= a && l[0] <= b);
  const p: Providers = {
    states: [{ name: "other", independent: true, view: mockView(truth.map(toEvent), m.contracts) }],
    since: async () => ({ block: LIVE, hash: `0x${LIVE.toString(16).padStart(64, "0")}`, timestamp: timeOf(LIVE), logs: [], meta: m }),
    logs: { name: "other", acl: async (a, b) => ({ logs: inRange(a, b).filter((l) => l[4] === CHAIN.acl.toLowerCase()), calls: 1 }), tokens: async (t, a, b) => ({ logs: inRange(a, b).filter((l) => t.includes(l[4])), calls: 1 }) },
    receipts: [{ name: "other", independent: true, of: async (hs) => truth.filter((l) => hs.includes(l[3])), blocks: async (bs) => truth.filter((l) => bs.includes(l[0])) }],
  };
  return verifyWith(A("holder"), tapeOf(truth, w.block, m), p, { checkpoints: 4, sampleBlocks: 4 });
}

describe("scanner audit", () => {
  it("1a: a stranger's OperatorSet that reuses a limit handle does not stop the hourly job", () => {
    const w = newWorld();
    for (let i = 0; i < 60; i++) w.tx((x) => x.allow("evil", "evil", `cap${i}`).allow("evil", `sock${i}`, `cap${i}`).operator("evil", `sock${i}`, "op", NEVER, `cap${i}`).operator("evil", "other", "op", 0, `cap${i}`));
    expect(() => job("limits", w, meta(["evil"], ["evil"]))).not.toThrow();
  });
  it("1b: it does not change the report of the holder whose limit it is", () => {
    const w = new World().tx((x) => x.allow("T", "T", "cap").allow("T", "holder", "cap").allow("T", "op", "cap").operator("T", "holder", "op", NEVER, "cap"));
    const before = map(w).summary.conclusion;
    expect(map(w.tx((x) => x.operator("fake", "nobody", "someone", 0, "cap"))).summary.conclusion).toBe(before);
  });
  it("2: an address with other bits in the upper 12 bytes of its word does not stop the hourly job", () => {
    const w = newWorld();
    for (let i = 0; i < 60; i++) w.tx((x) => x.operator("fake", `sock${i}`, "engine", NEVER));
    const dirty = (l: SlimLog): SlimLog => [l[0], l[1], l[2], l[3], l[4], [l[5][0]!, l[5][1]!, `0x01${l[5][2]!.slice(4)}`], l[6]];
    expect(() => job("dirty", w, m0, dirty)).not.toThrow();
  });
  it("3: events about the zero address do not enter the file of everybody who ever got a mint", () => {
    const w = new World().transfer("T", "0", "holder", "a1").tx((x) => { for (let i = 0; i < MAX_EVENTS; i++) x.operator("fake", "0", "x", 0); });
    expect(holderRows(index(w.events.map(encode)), A("holder")).length).toBeLessThan(100);
  });
  it("4: observer events are reduced in time that grows with their number", () => {
    const run = (n: number) => {
      const events = Array.from({ length: n }, (_, i): Ev => ({ kind: "observer", block: 1_000 + i, tx: 0, log: 0, hash: "0x1", token: A("fake"), account: nth(i) as Hex, previous: A("0"), current: A("x") }));
      const t = performance.now();
      reduce(events);
      return performance.now() - t;
    };
    const best = (n: number) => Math.min(run(n), run(n), run(n));
    run(3_000);
    const [a, b] = [best(5_000), best(20_000)];
    expect(b / a, `20,000 events took ${Math.round(b)} ms, 5,000 took ${Math.round(a)} ms`).toBeLessThan(8);
  });

  /** test/FirstGrant.t.sol: the payer's contract opens the token's own values before the token does. */
  const early = () =>
    new World().tx((x) => x.operator("T", "holder", "op", NEVER)).tx((x) => {
      x.allow("app", "holder", "a1").allow("app", "spy", "b1").allow("app", "holder", "b1");
      x.allow("T", "app", "bal").allow("T", "T", "b1").allow("T", "holder", "b1").allow("T", "app", "a1").allow("T", "holder", "a1").allow("T", "T", "a1").transferEvent("T", "app", "holder", "a1");
    });
  it("5a: a payment that the payer opened first is still the holder's, and the operator can move it now", () => {
    const e = map(early());
    expect.soft(e.tokens.map((t) => t.token)).toEqual([up("T")]);
    expect.soft(e.canMove.map((o) => o.account)).toEqual([up("op")]);
    expect.soft(e.notCounted.transfersTheHolderCannotRead).toBe(0);
    expect(e.summary.conclusion).not.toMatch(/You hold no confidential token/);
  });
  it("5b: verify does not say PASS to a report that misses a token the holder has", async () => {
    const r = await verdict(early());
    expect(`${r.verdict}: ${r.exposureConclusion}`).not.toMatch(/^PASS: You hold no confidential token/);
  });

  it("6: 27,000 grants of one attacker do not take the page away from a treasury with 420 events", () => {
    const events: Ev[] = [];
    const holder = `0x000${"ab".repeat(18)}a` as Hex;
    let block = 1_000;
    const add = (e: object) => events.push({ block, tx: 0, log: events.length, hash: `0x${block.toString(16).padStart(64, "0")}`, ...e } as Ev);
    for (let i = 0; i < 60; i++, block++) {
      for (const [account, handle] of [["T", "b"], [holder, "b"], ["p", "a"], [holder, "a"], ["T", "a"], ["p", "a"]]) add({ kind: "allow", caller: A("T"), account: A(account!), handle: H(`${handle}${i}`) });
      add({ kind: "transfer", token: A("T"), layout: 1, from: A("p"), to: holder, amount: H(`a${i}`) });
    }
    for (let h = 0; h < 90; h++, block++) for (let i = 0; i < 300; i++) add({ kind: "allow", caller: A("evil"), account: nth(h * 300 + i, "f"), handle: H(`evil${h}`) });
    for (const [path, f] of siteFiles(index(events.map(encode), meta(["T", "evil"])), asOf(block), {})) if (path === bucketOf(holder)) { expect((f as Bucket).holders[holder]).toBe(420); return; }
  });

  /** ERC7984Freezable.confidentialAvailable(account) is public: it opens one more value of the token to the account. */
  const available = () => new World().transfer("T", "app", "holder", "a1", (x) => x.allow("T", "T", "free").allow("T", "holder", "free")).tx((x) => x.allow("holder", "spy", "holder:a1"));
  it("7a: a reader of the current balance is named as one, also if the token opened another value after the payment", () => {
    expect(map(available()).permanentAccess.find((r) => r.account === up("spy"))!.currentBalanceOf).toEqual(["T"]);
  });
  it("7b: verify does not say FAIL about a history that is complete", async () => {
    const r = await verdict(available());
    expect(r.verdict, r.conclusion).toBe("PASS");
  });

  it("8: 500 operators on a fake token with a known name are not counted as able to move the holder's tokens", () => {
    const m = meta(["T", "fake"], ["T", "fake"]);
    m.tokens[A("T")]!.symbol = m.tokens[A("fake")]!.symbol = "cUSDCMock";
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", NEVER));
    w.tx((x) => { x.allow("fake", "fake", "v").allow("fake", "holder", "v").transferEvent("fake", "x", "holder", "v"); for (let i = 1; i <= 500; i++) x.operator("fake", "holder", nth(i), NEVER); });
    const e = map(w, m);
    expect.soft(new Set(e.canMove.map((o) => o.reason)).size, "the real and the fake finding read the same").toBeGreaterThan(1);
    expect(e.summary.conclusion).not.toMatch(/^501 accounts need review: 501 can move your tokens/);
  });
  it("9: the auditor of a multisig's total is not told that it disclosed something", () => {
    const D = CHAIN.disclosureContracts.at(-1)!;
    const e = map(new World().transfer("T", "payer", "holder", "a1").tx((x) => x.allow(D, D, "total").allow(D, "dao", "total").allow(D, "holder", "total")), meta(["T", D, "dao"]));
    expect(e.summary.conclusion).not.toMatch(/You disclosed 1 total to 1 auditor/);
  });
  it("10a: after a token's upgrade to the second layout, ending an old operator uses the function that exists", () => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", NEVER)).tx((x) => x.operator("T", "payer", "other", NEVER, "cap"));
    const { data } = fixPlan(map(w)).findings.find((f) => f.account === up("op"))!.call!;
    expect(data.slice(0, 10)).toBe(toFunctionSelector("setOperator(address,uint48,bytes32,bytes)"));
  });
  it("10b: a token that emits both layouts for one change: a limited operator is not said to move any amount", () => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", NEVER, "cap").operator("T", "holder", "op", NEVER));
    expect(map(w).canMove[0]!.reason).not.toMatch(/any amount/);
  });
  it("11: a treasury that a stranger flooded with fake payments is not called an app", async () => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => { for (let i = 0; i < MAX_EVENTS; i++) x.transferEvent("fake", "x", "holder", "nothing"); });
    const files = new Map<string, unknown>([["index.json", { asOf: asOf(w.block) }]]);
    for (const [path, f] of siteFiles(index(w.events.map(encode)), asOf(w.block), {})) if (!path.startsWith("b/") || path === bucketOf(A("holder"))) files.set(path, f);
    const answer = await loadSaved(A("holder"), async (p) => files.get(p) ?? null).then((s) => s.report.summary.conclusion, (e: Error) => e.message);
    expect(answer).not.toMatch(/It is probably an app, not a treasury/);
  });
  it("12: what only a token's event claims is not stated as something the holder did", () => {
    const e = map(new World().tx((x) => x.operator("fake", "holder", "friend", NEVER).observer("fake", "holder", "0", "friend")));
    expect(fixPlan(e).findings.map((f) => f.proof[0]!.text).join(" ")).not.toMatch(/You made it your operator|It became your observer/);
  });
  it("13: a token's delegation for one contract is not described as access to every holder's amounts", () => {
    const w = new World().transfer("T", "payer", "holder", "a1", (x) => x.allow("T", "app", "a1")).tx((x) => x.delegate("T", "reader", "app", FOREVER));
    expect(map(w).tokenLevelReaders.find((t) => t.token === up("T"))!.readers[0]!.reason).not.toMatch(/every holder's amounts/);
  });
  it("14: access that came before the operator permission is not explained by it", () => {
    const w = new World().transfer("T", "payer", "holder", "a1", (x) => x.allow("T", "spy", "holder:a1")).tx((x) => x.operator("T", "holder", "spy", 0));
    expect(map(w).permanentAccess.find((x) => x.account === up("spy"))!.reasons[0]!.text).not.toMatch(/It moved your T as your operator/);
  });
  it("15: an operator event that does not decode is counted in the report, as core/events.ts says", () => {
    const w = new World().transfer("T", "payer", "holder", "a1");
    const all3 = [w.block + 1, 0, 0, `0x${"77".repeat(32)}`, A("T"), [TOPIC.OPERATOR_V1, word("holder"), word("op"), `0x${NEVER.toString(16).padStart(64, "0")}`], "0x"] as SlimLog;
    expect(toEvent(all3).kind).toBe("malformed");
    expect(JSON.stringify(scanReport(A("holder"), [...w.events.map(encode), all3].map(toEvent), m0, asOf(w.block + 1)))).toMatch(/malformed|not decode|cannot be read/i);
  });
  it("16: a value published together with one of the holder's, which reaches the holder later, may be older", () => {
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.allow("app", "app", "v").allow("app", "spy", "v")).tx((x) => x.open("payer", "a1", "v"));
    const cut = w.block;
    const logs = w.tx((x) => x.allow("app", "holder", "v")).events.map(encode);
    const x = index(logs.filter((l) => l[0] <= cut));
    const saved = reduce(mergeLogs(holderFile(x, A("holder"), asOf(cut), {}).logs, delegationsOf(x)).map(toEvent));
    expect([...mayBeOlder(lateValues(saved, logs.filter((l) => l[0] > cut).map(toEvent), A("holder")), new Map())]).toEqual([H("v")]);
  });
  it("17: the limits of a PASS name access that leaves no event on the holder's values", () => {
    expect(COVERS.no.join(" ")).toMatch(/comput|derived|temporary/i);
  });
  it("18: a plan for many findings takes time that grows with their number", () => {
    const plan = (n: number) => {
      const e = map(new World().tx((x) => { for (let i = 1; i <= n; i++) x.operator("fake", "holder", nth(i), NEVER); }));
      const t = performance.now();
      fixPlan(e);
      return performance.now() - t;
    };
    const best = (n: number) => Math.min(plan(n), plan(n), plan(n));
    plan(1_000);
    const [a, b] = [best(3_500), best(14_000)];
    expect(b / a, `14,000 findings took ${Math.round(b)} ms, 3,500 took ${Math.round(a)} ms`).toBeLessThan(8);
  });
});
