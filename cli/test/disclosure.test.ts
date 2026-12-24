import { existsSync, readFileSync } from "node:fs";
import { encodeAbiParameters, encodeEventTopics, keccak256, stringToHex, toEventSelector, toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import { checkDisclosure, expiriesToDate, readDisclosure, type Sure } from "../core/disclosure.js";
import { blocksAt } from "../core/choose.js";
import { toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { deployments } from "../lib/deployments.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";
import { timeOf } from "./mockview.js";
import { A, encode, FOREVER, H, meta, World } from "./world.js";

const SD = A("SD");
const NONE = "0";
/** Payments 1 to 3 to the holder in blocks 1002 to 1004, with other events around them. */
const base = () =>
  new World()
    .transfer("T", "payer", "holder", "early") // 1001
    .transfer("T", "payer", "holder", "p1") // 1002
    .transfer("T", "shop", "holder", "p2") // 1003
    .transfer("T", "payer", "holder", "p3") // 1004
    .transfer("T", "holder", "shop", "out") // 1005
    .transfer("U", "payer", "holder", "otherToken") // 1006
    .transfer("T", "payer", "shop", "strangers") // 1007
    .transfer("T", NONE, "holder", "mint") // 1008
    .transfer("T", "holder", NONE, "burn"); // 1009
const m = meta(["T", "U", "SD"], ["T", "U"]);

function logs(amounts: Hex[][], o: { direction?: 0 | 1; from?: number; to?: number; closed?: boolean; cancelled?: boolean } = {}): SlimLog[] {
  const at = (n: number, topics: unknown, data: Hex): SlimLog => [2_000 + n, 0, 0, `0x${String(n).padStart(64, "0")}`, SD, topics as Hex[], data];
  const topics = (eventName: "Opened" | "Added" | "Closed" | "Cancelled") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id: 7n, holder: A("holder"), auditor: A("auditor") } } as never);
  const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
  return [
    at(0, topics("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A("T"), o.direction ?? 0, BigInt(o.from ?? 1_002), BigInt(o.to ?? 1_009), stringToHex("Q4 \u0007books", { size: 32 })])),
    ...amounts.map((a, i) => at(1 + i, topics("Added"), t(["bytes32[]"], [a]))),
    ...(o.cancelled ? [at(8, topics("Cancelled"), "0x")] : []),
    ...(o.closed === false || o.cancelled ? [] : [at(9, topics("Closed"), t(["bytes32", "uint256"], [H("total"), BigInt(amounts.flat().length)]))]),
  ];
}
const sure: Sure = { payments: { to: 9_999, whole: true, by: "second", differs: [] }, total: { whole: true, differs: [] }, listed: true, apart: true };
const check = (amounts: Hex[][], o: Parameters<typeof logs>[1] = {}, w = base()) => {
  const d = readDisclosure(logs(amounts, o), SD, 7n)!;
  const last = w.block;
  const s = reduce(w.events.map(encode).map(toEvent));
  // On a real chain, the command looks up the first block at or after each expiry.
  return checkDisclosure(s, d, timeOf(last), m, sure, new Map(expiriesToDate(s, d, timeOf(last)).map((t) => [t, Number(t) - timeOf(0)])));
};
const all = [[H("p1"), H("p2")], [H("p3")]];

describe("disclosure check", () => {
  it("reads a disclosure from the contract's events", () => {
    expect(readDisclosure(logs(all), SD, 7n)).toMatchObject({ holder: A("holder"), auditor: A("auditor"), token: A("T"), direction: "in", firstBlock: 1_002, lastBlock: 1_009, label: "Q4 books", amounts: all.flat(), total: H("total") });
    expect(readDisclosure(logs(all), SD, 8n)).toBeNull();
  });

  it("is COMPLETE when every payment of the period is in the total and nothing else is", () => {
    const r = check(all);
    expect(r).toMatchObject({ result: "COMPLETE", payments: 3, missing: [], extra: [], warnings: [] });
    expect(r.conclusion).toMatch(/^COMPLETE: the total holds all 3 payments/);
    expect(r.conclusion).toContain("This cannot show whether the holder has other wallets.");
  });

  it("lists mints and burns apart, and a total that holds one is not complete: the holder can make them itself (P7-F)", () => {
    expect(check(all).mintsAndBurns).toEqual([expect.objectContaining({ amount: H("mint"), included: false })]);
    const r = check([...all, [H("mint")]]);
    expect(r.result).toBe("NOT COMPLETE");
    expect(r.extra).toEqual([{ amount: H("mint"), reason: expect.stringMatching(/not a payment/) }]);
    expect(r.mintsAndBurns).toEqual([expect.objectContaining({ amount: H("mint"), included: true })]);
    expect(r.conclusion).toContain("1 mint or burn in the period, listed separately (1 in the total).");
  });

  it("names a payment that was left out", () => {
    const r = check([[H("p1"), H("p3")]]);
    expect(r.result).toBe("NOT COMPLETE");
    expect(r.missing).toEqual([expect.objectContaining({ amount: H("p2"), block: 1_003, reason: "not in the disclosure" })]);
    expect(r.conclusion).toMatch(/^NOT COMPLETE: 1 payment missing/);
  });

  it("a payment that the auditor can read by itself is not missing, whoever opened it (P6-C1)", () => {
    const without = [[H("p1"), H("p3")]];
    for (const f of [(x: World) => x.allow("shop", "auditor", "p2"), (x: World) => x.open("shop", "p2")]) {
      const r = check(without, {}, base().tx(f));
      expect(r).toMatchObject({ result: "COMPLETE", payments: 2, missing: [], apart: [expect.objectContaining({ amount: H("p2") })] });
      expect(r.conclusion).toMatch(/holds all 2 payments .* that the auditor cannot read directly, and nothing else\. 1 more payment/); // "all" and "1 more" alone would contradict each other
      expect(r.conclusion).toContain("1 more payment in the period is not in the total, because the auditor can read it directly.");
    }
    // Access that ends does not count: the auditor may not have looked.
    expect(check(without, {}, base().tx((x) => x.delegate("shop", "auditor", "T", FOREVER))).result).toBe("NOT COMPLETE");
    // Somebody else's access does not either.
    expect(check(without, {}, base().tx((x) => x.allow("shop", "helper", "p2"))).result).toBe("NOT COMPLETE");
  });

  it.each([
    ["early", "a payment outside the period, in block 1001"],
    ["out", "a payment in the other direction (out)"],
    ["strangers", "a payment between other accounts"],
    ["holder:p1", "a balance, not a payment"],
    ["otherToken", "not the amount of any T transfer of this holder"],
    ["copiedTotal", "not the amount of any T transfer of this holder"],
  ])("names an amount that should not be there: %s", (name, reason) => {
    const r = check([...all, [H(name)]]);
    expect(r.result).toBe("NOT COMPLETE");
    expect(r.extra).toEqual([{ amount: H(name), reason }]);
  });

  it("checks the other direction and a period with a hole", () => {
    expect(check([[H("out")]], { direction: 1 })).toMatchObject({ result: "COMPLETE", payments: 1, mintsAndBurns: [expect.objectContaining({ amount: H("burn") })] });
    expect(check([[H("p1"), H("p2")]], { to: 1_003 }).result).toBe("COMPLETE");
  });

  it("says when the disclosure is not closed", () => {
    expect(check(all, { closed: false })).toMatchObject({ result: "NOT CLOSED" });
  });

  it("says when the disclosure was cancelled", () => {
    const r = check(all, { cancelled: true });
    expect(r.result).toBe("CANCELLED");
    expect(r.conclusion).toMatch(/^CANCELLED in block 2008: the auditor never got a total, and never will from this disclosure\./);
  });

  it("does not trust one payment that was paid twice with the same encrypted amount", () => {
    const w = base().transfer("T", "payer", "holder", "p1");
    const r = check(all, { to: 1_010 }, w);
    expect(r.result).toBe("NOT COMPLETE");
    expect(r.missing[0]!.reason).toContain("paid 2 times");
  });

  it("warns when the auditor can see more than the total", () => {
    const see = (f: (w: World) => World) => check(all, {}, f(base())).warnings.join(" ");
    expect(see((w) => w.tx((x) => x.allow("holder", "auditor", "p2")))).toBe("The auditor can read 1 of the 3 payments in this total directly, which cannot be undone.");
    expect(see((w) => w.tx((x) => x.delegate("holder", "auditor", "T", FOREVER)))).toContain("can read 3 of the 3 payments in this total as the holder's delegate (no expiry)");
    expect(see((w) => w.tx((x) => x.delegate("holder", "auditor", "*", FOREVER)))).toContain("as the holder's delegate (no expiry)");
    expect(see((w) => w.tx((x) => x.delegate("T", "auditor", "*", FOREVER)))).toContain("as the delegate of");
    expect(see((w) => w.tx((x) => x.delegate("payer", "auditor", "T", FOREVER)))).toContain("can read 2 of the 3 payments in this total as the delegate of");
    expect(see((w) => w.tx((x) => x.open("holder", "p1")))).toContain("1 payment in this total is public");
    expect(see((w) => w.tx((x) => x.delegate("holder", "somebody", "*", FOREVER)))).toBe("");
  });

  it("says apart what the auditor can read outside this total", () => {
    const r = check(all, {}, base().tx((x) => x.allow("holder", "auditor", "early")));
    expect(r.warnings).toEqual([]);
    expect(r.elsewhere).toEqual(["The auditor can read 1 other amount or balance of the holder directly, which cannot be undone."]);
    expect(r.conclusion).not.toContain("Warning");
  });
});

describe("P4-A4: an ex-delegate is judged by the time of each payment", () => {
  /** p1 to p3 are in blocks 1003 to 1005 when the first event is in block 1001. */
  const pay = (w: World, ...ps: string[]) => ps.reduce((x, p) => x.transfer("T", "payer", "holder", p), w);
  const grant = (w: World, contract = "T", expiry = FOREVER, by = "holder") => w.tx((x) => x.delegate(by, "auditor", contract, expiry));
  const see = (w: World) => check(all, { from: 1_001, to: w.block }, w);
  const ALL = ["p1", "p2", "p3"];

  it.each(["T", "*"])("no warning when every payment came after the delegation ended (scope %s)", (c) => {
    const r = see(pay(grant(grant(new World(), c), c, 0n), ...ALL));
    expect(r).toMatchObject({ result: "COMPLETE", warnings: [], known: [] });
    expect(r.conclusion).not.toContain("Warning");
  });

  it("gives the number of payments it could read", () => {
    const r = see(pay(grant(pay(grant(new World()), "p1", "p2"), "T", 0n), "p3"));
    expect(r.known).toEqual([H("p1"), H("p2")]);
    expect(r.warnings).toEqual(["The auditor could read 2 of the 3 payments in this total while it was the holder's delegate, until block 1004. It may still know them."]);
    expect(r.conclusion).toContain("Warning: The auditor could read 2 of the 3");
  });

  it("counts older payments too: a delegation also opens what came before it", () => {
    expect(see(grant(grant(pay(new World(), ...ALL)), "T", 0n)).known).toHaveLength(3);
  });

  it("ends a delegation in the very second it expires", () => {
    // p1 to p3 are in blocks 1002 to 1004
    const until = (block: number) => see(pay(grant(new World(), "T", BigInt(timeOf(block))), ...ALL));
    expect(until(1_003).known).toEqual([H("p1")]);
    expect(until(1_003).warnings[0]).toMatch(/1 of the 3 payments .* until 1970-01-12 14:03 UTC/);
    expect(until(1_002).known).toEqual([]);
    expect(until(1_002).warnings).toEqual([]);
  });

  it("adds up several periods, and does not forget one that was replaced", () => {
    let w = grant(new World(), "T", BigInt(timeOf(1_003))); // 1001, over from 1003
    w = pay(w, "p1", "p2"); // 1002, 1003
    w = pay(grant(grant(w, "T"), "T", 0n), "p3"); // open and closed again before p3
    expect(see(w).known).toEqual([H("p1"), H("p2")]);
    const shorter = pay(grant(pay(grant(new World()), "p1"), "T", BigInt(timeOf(1_003))), "p2", "p3");
    expect(see(shorter).known).toEqual([H("p1")]);
  });

  it("covers the ended delegations of other readers, which the contract cannot see either", () => {
    const r = see(grant(grant(pay(new World(), ...ALL), "T", FOREVER, "payer"), "T", 0n, "payer"));
    expect(r.warnings[0]).toMatch(/could read 3 of the 3 payments in this total while it was the delegate of 0x/);
  });

  it("does not count a payment whose access was given after the delegation ended", () => {
    const w = grant(grant(pay(new World(), ...ALL), "app", FOREVER), "app", 0n).tx((x) => ALL.forEach((p) => x.allow("holder", "app", p)));
    expect(see(w).known).toEqual([]);
  });

  it("warns when two balances the auditor can read enclose some of the payments, and not when they enclose all", () => {
    const w = () => pay(new World(), "p0", ...ALL);
    const give = (x: World, ...bs: string[]) => x.tx((y) => bs.forEach((b) => y.allow("holder", "auditor", `holder:${b}`)));
    const r = (x: World) => check(all, { from: 1_002, to: x.block }, x);
    expect(r(give(w(), "p1", "p2")).warnings).toEqual(["The auditor can read balances from before and after 1 of the 3 payments in this total, and the difference shows what came in or went out between them."]);
    expect(r(give(w(), "p1", "p2")).known).toEqual([H("p2")]);
    expect(r(give(w(), "p2")).warnings).toEqual([]);
    expect(r(give(w(), "p0", "p3")).warnings).toEqual([]);
    expect(r(give(w(), "p0", "p1", "p3")).known).toHaveLength(3);
  });

  it("finds the first block at or after an expiry from the blocks' own timestamps", async () => {
    const times = [10, 10, 11, 13, 13, 14, 20]; // blocks 100 to 106; blocks can share a second, or skip some
    const at = async (ts: bigint[]) => [...(await blocksAt(ts, async (b) => times[b - 100]!, 100, 106)).values()];
    expect(await at([9n, 10n, 11n, 12n, 13n, 14n, 15n, 20n])).toEqual([100, 100, 102, 103, 103, 105, 106, 106]);
    await expect(at([21n])).rejects.toThrow("older than");
  });
});

const ARTIFACT = "out/ScopedDisclosure.sol/ScopedDisclosure.json";
describe.skipIf(!existsSync(ARTIFACT))("the compiled contract", () => {
  type Item = { type: string; name: string; inputs?: { type: string }[]; stateMutability?: string };
  // This body also runs when the tests are skipped, as in a clone without Foundry's build output.
  const text = existsSync(ARTIFACT) ? readFileSync(ARTIFACT, "utf8") : '{"abi":[],"deployedBytecode":{"object":"0x"}}';
  const { abi, deployedBytecode } = JSON.parse(text) as { abi: Item[]; deployedBytecode: { object: Hex } };
  const names = (type: string, list: readonly unknown[]) => (list as Item[]).filter((x) => x.type === type);

  it("has the same events, errors and functions as the CLI's copy of its interface", () => {
    for (const kind of ["event", "error", "function"] as const) {
      const of = (list: readonly unknown[]) => names(kind, list).map((x) => (kind === "event" ? toEventSelector(x as never) : toFunctionSelector(`${x.name}(${x.inputs!.map((i) => i.type).join()})`))).sort();
      const mine = of(DISCLOSURE_ABI);
      // Zama's base contract adds one view function, and the FHE library its own errors.
      const theirs = of(abi.filter((x) => x.name !== "confidentialProtocolId"));
      if (kind === "error") expect(theirs).toEqual(expect.arrayContaining(mine)); 
      else expect(theirs).toEqual(mine);
    }
  });

  it("has five ways to change something, and only disclose takes amounts and an account: it opens for the auditor that all of them are checked against", () => {
    const writing = names("function", abi).filter((f) => f.stateMutability !== "view" && f.stateMutability !== "pure");
    expect(writing.map((f) => f.name).sort()).toEqual(["add", "cancel", "close", "disclose", "open"]);
    const withAmount = writing.filter((f) => f.inputs!.some((i) => i.type === "bytes32[]"));
    expect(Object.fromEntries(withAmount.map((f) => [f.name, f.inputs!.map((i) => i.type).join()]))).toEqual({ add: "uint256,bytes32[]", disclose: "address,address,uint8,uint256,uint256,bytes32,bytes32[]" });
  });

  it.skipIf(!deployments().ScopedDisclosure)("is the contract that is deployed", () => {
    expect(deployments().ScopedDisclosure!.codeHash).toBe(keccak256(deployedBytecode.object));
  });
});
