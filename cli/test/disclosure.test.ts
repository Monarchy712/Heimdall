import { existsSync, readFileSync } from "node:fs";
import { encodeAbiParameters, encodeEventTopics, keccak256, stringToHex, toEventSelector, toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import { checkDisclosure, readDisclosure } from "../core/disclosure.js";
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

function logs(amounts: Hex[][], o: { direction?: 0 | 1; from?: number; to?: number; closed?: boolean } = {}): SlimLog[] {
  const at = (n: number, topics: unknown, data: Hex): SlimLog => [2_000 + n, 0, 0, `0x${String(n).padStart(64, "0")}`, SD, topics as Hex[], data];
  const topics = (eventName: "Opened" | "Added" | "Closed") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id: 7n, holder: A("holder"), auditor: A("auditor") } } as never);
  const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
  return [
    at(0, topics("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [A("T"), o.direction ?? 0, BigInt(o.from ?? 1_002), BigInt(o.to ?? 1_009), stringToHex("Q4 \u0007books", { size: 32 })])),
    ...amounts.map((a, i) => at(1 + i, topics("Added"), t(["bytes32[]"], [a]))),
    ...(o.closed === false ? [] : [at(9, topics("Closed"), t(["bytes32", "uint256"], [H("total"), BigInt(amounts.flat().length)]))]),
  ];
}
const check = (amounts: Hex[][], o: Parameters<typeof logs>[1] = {}, w = base()) => {
  const d = readDisclosure(logs(amounts, o), SD, 7n)!;
  const last = w.block;
  return checkDisclosure(reduce(w.events.map(encode).map(toEvent)), d, timeOf(last), m);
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

  it("lists mints and burns apart, whether they are in the total or not", () => {
    expect(check(all).mintsAndBurns).toEqual([expect.objectContaining({ amount: H("mint"), included: false })]);
    const r = check([...all, [H("mint")]]);
    expect(r.result).toBe("COMPLETE");
    expect(r.mintsAndBurns).toEqual([expect.objectContaining({ amount: H("mint"), included: true })]);
    expect(r.conclusion).toContain("1 mint or burn in the period, listed separately (1 in the total).");
  });

  it("names a payment that was left out", () => {
    const r = check([[H("p1"), H("p3")]]);
    expect(r.result).toBe("NOT COMPLETE");
    expect(r.missing).toEqual([expect.objectContaining({ amount: H("p2"), block: 1_003, reason: "not in the disclosure" })]);
    expect(r.conclusion).toMatch(/^NOT COMPLETE: 1 payment missing/);
  });

  it.each([
    ["early", "a payment outside the period, in block 1001"],
    ["out", "a payment in the other direction (out)"],
    ["strangers", "a payment between other accounts"],
    ["holder:p1", "a balance, not a payment"],
    ["otherToken", "not the amount of any T transfer"],
    ["copiedTotal", "not the amount of any T transfer"],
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

  it("does not trust one payment that was paid twice with the same encrypted amount", () => {
    const w = base().transfer("T", "payer", "holder", "p1");
    const r = check(all, { to: 1_010 }, w);
    expect(r.result).toBe("NOT COMPLETE");
    expect(r.missing[0]!.reason).toContain("paid 2 times");
  });

  it("warns when the auditor can see more than the total", () => {
    const see = (f: (w: World) => World) => check(all, {}, f(base())).warnings.join(" ");
    expect(see((w) => w.tx((x) => x.allow("holder", "auditor", "p2")))).toContain("1 single amount or balance of the holder directly, which cannot be undone, 1 of them in this total");
    expect(see((w) => w.tx((x) => x.delegate("holder", "auditor", "T", FOREVER)))).toContain("as the holder's delegate (no expiry)");
    expect(see((w) => w.tx((x) => x.delegate("holder", "auditor", "*", FOREVER)))).toContain("as the holder's delegate (no expiry)");
    expect(see((w) => w.tx((x) => x.delegate("T", "auditor", "*", FOREVER)))).toContain("as the delegate of");
    expect(see((w) => w.tx((x) => x.delegate("payer", "auditor", "T", FOREVER)))).toContain("as the delegate of");
    expect(see((w) => w.tx((x) => x.delegate("holder", "auditor", "*", FOREVER)).tx((x) => x.delegate("holder", "auditor", "*", 0n)))).toContain("was the holder's delegate before");
    expect(see((w) => w.tx((x) => x.open("holder", "p1")))).toContain("1 amount in this total is public");
    expect(see((w) => w.tx((x) => x.delegate("holder", "somebody", "*", FOREVER)))).toBe("");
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

  it("can only be changed through open, add and close, and none of them takes an amount and an account (B3)", () => {
    const writing = names("function", abi).filter((f) => f.stateMutability !== "view" && f.stateMutability !== "pure");
    expect(writing.map((f) => f.name).sort()).toEqual(["add", "close", "open"]);
    const withAmount = writing.filter((f) => f.inputs!.some((i) => i.type === "bytes32[]"));
    expect(withAmount.map((f) => f.name)).toEqual(["add"]);
    expect(withAmount[0]!.inputs!.map((i) => i.type)).toEqual(["uint256", "bytes32[]"]);
  });

  it.skipIf(!deployments().ScopedDisclosure)("is the contract that is deployed", () => {
    expect(deployments().ScopedDisclosure!.codeHash).toBe(keccak256(deployedBytecode.object));
  });
});
