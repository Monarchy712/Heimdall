import { describe, expect, it } from "vitest";
import { blocksAt, choose, type Wanted } from "../core/choose.js";
import { mayRead, paymentsOf, wayToRead } from "../core/payments.js";
import { reduce } from "../core/reducer.js";
import { notRead } from "../core/refusal.js";
import { CHAIN } from "../lib/chains.js";
import { A, FOREVER, H, meta, World } from "./world.js";

const m = meta(["T"], ["T"]);
const NOW = 1_800_000_000;
const want = (o: Partial<Wanted> = {}): Wanted => ({ holder: A("holder"), auditor: A("auditor"), token: A("T"), direction: "in", from: 1_001, to: 1_100, ...o });
/** Payments in blocks 1001 to 1004. */
const four = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "shop", "holder", "p2").transfer("T", "payer", "holder", "p3").transfer("T", "shop", "holder", "p4");
const pick = (w: World, o: Partial<Wanted> = {}, used?: Map<`0x${string}`, string>) => choose(reduce(w.events), want(o), NOW, m, used);

describe("which payments a total may contain (P5-E3)", () => {
  it("takes every payment of the period, on the wanted side, and leaves mints out", () => {
    const w = four().transfer("T", "holder", "shop", "out").transfer("T", "0", "holder", "mint");
    expect(pick(w)).toMatchObject({ amounts: ["p1", "p2", "p3", "p4"].map(H), mintsAndBurns: 1, problem: null, since: null });
    expect(pick(w, { from: 1_002, to: 1_003 }).amounts).toEqual([H("p2"), H("p3")]);
  });

  it("one payment or none is refused: the total would be the payment", () => {
    expect(pick(four(), { to: 1_001 }).problem).toMatchObject({ code: "too few", text: expect.stringMatching(/only 1 payment.*at least 2/) });
    expect(pick(four(), { from: 1_050 }).problem).toMatchObject({ code: "too few", text: expect.stringMatching(/no payment/) });
  });

  it("a payment that the auditor can read for good stays out of the total, whoever opened it (P6-C1)", () => {
    // A stranger pays 0, and makes that amount public or opens it to the auditor. That must not block a year of totals.
    const read = pick(four().tx((w) => w.allow("payer", "auditor", "p2")));
    expect(read).toMatchObject({ problem: null, amounts: ["p1", "p3", "p4"].map(H), apart: [expect.objectContaining({ amount: H("p2") })] });
    expect(pick(four().tx((w) => w.open("payer", "p3")))).toMatchObject({ problem: null, amounts: ["p1", "p2", "p4"].map(H), apart: [expect.objectContaining({ amount: H("p3") })] });
    const none = pick(four().tx((w) => w.allow("payer", "auditor", "p1").allow("payer", "auditor", "p2").allow("payer", "auditor", "p3")));
    expect(none.problem).toMatchObject({ code: "too few", text: expect.stringMatching(/only 1 payment in this period that the auditor cannot read already/) });
  });

  it("a payment the auditor could read for a while is refused, and the period after it is offered", () => {
    const w = new World().tx((x) => x.delegate("payer", "auditor", "T", FOREVER)).transfer("T", "payer", "holder", "p1").tx((x) => x.delegate("payer", "auditor", "T", 0n)).transfer("T", "shop", "holder", "p2").transfer("T", "shop", "holder", "p3");
    const r = pick(w);
    expect(r.problem).toMatchObject({ code: "known", text: expect.stringMatching(/subtract them from the total/) });
    expect(r.since).toEqual({ from: 1_003, to: 1_100, payments: 2 });
  });

  it("somebody else who is the holder's delegate for the disclosure contract could read what it may use (P6-C1)", () => {
    for (const c of CHAIN.disclosureContracts) {
      const w = four().tx((x) => x.delegate("holder", "helper", c, FOREVER));
      expect(pick(w).problem).toMatchObject({ code: "another delegate", text: expect.stringMatching(/is your delegate for Heimdall's own contract.*End that permission first/) });
      expect(pick(w.tx((x) => x.delegate("holder", "helper", c, 0n))).problem).toBeNull();
    }
    // A delegate for the token reads the payments anyway, so the contract opens nothing new to it.
    expect(pick(four().tx((x) => x.delegate("holder", "helper", CHAIN.disclosureContracts[1]!, FOREVER).delegate("holder", "helper", "T", FOREVER))).problem).toBeNull();
  });

  it("the other side made the auditor its delegate for the disclosure contract: it could read those payments soon (P6-C1)", () => {
    const r = pick(four().tx((x) => x.delegate("payer", "auditor", CHAIN.disclosureContracts[1]!, FOREVER)));
    expect(r.problem).toMatchObject({ code: "known", text: expect.stringMatching(/other side of 2 payments made this auditor its delegate/) });
    expect(r.since).toBeNull();
  });

  it("a former delegate: offers the period since its access ended", () => {
    const w = new World().transfer("T", "payer", "holder", "p1").tx((x) => x.delegate("holder", "auditor", "T", FOREVER)).transfer("T", "payer", "holder", "p2").tx((x) => x.delegate("holder", "auditor", "T", 0n)).transfer("T", "shop", "holder", "p3").transfer("T", "shop", "holder", "p4");
    const r = pick(w);
    expect(r.problem?.code).toBe("known");
    // blocks: p1 1001, granted 1002, p2 1003, ended 1004, p3 1005, p4 1006
    expect(r.since).toEqual({ from: 1_004, to: 1_100, payments: 2 });
    expect(pick(w, { from: r.since!.from }).problem).toBeNull();
  });

  it("offers nothing if fewer than two unknown payments are left", () => {
    const w = new World().transfer("T", "payer", "holder", "p1").tx((x) => x.delegate("holder", "auditor", "T", FOREVER)).transfer("T", "payer", "holder", "p2").tx((x) => x.delegate("holder", "auditor", "T", 0n)).transfer("T", "shop", "holder", "p3");
    expect(pick(w)).toMatchObject({ problem: { code: "known" }, since: null });
  });

  it.each([
    ["for the token", "T"],
    ["for every contract", "*"],
    ["for the disclosure contract", CHAIN.disclosureContracts[1]!],
  ])("somebody who is a delegate %s right now is refused, as the contract does", (_what, contract) => {
    const r = pick(four().tx((w) => w.delegate("holder", "auditor", contract, FOREVER)));
    expect(r.problem).toMatchObject({ code: "delegate", text: expect.stringMatching(/End that permission first/) });
    expect(r.since).toBeNull();
  });

  it("a payment is never in two totals for one auditor", () => {
    const r = pick(four(), {}, new Map([[H("p1"), "3"]]));
    expect(r.problem).toMatchObject({ code: "used", text: expect.stringMatching(/disclosure 3/) });
    expect(r.since).toEqual({ from: 1_002, to: 1_100, payments: 3 });
  });

  it("a payment that the token never let the holder read, an amount paid twice, and the holder as auditor", () => {
    const hidden = four().tx((w) => w.allow("T", "T", "x").transferEvent("T", "payer", "holder", "x")).transfer("T", "shop", "holder", "p6").transfer("T", "shop", "holder", "p7");
    expect(pick(hidden)).toMatchObject({ problem: { code: "not readable" }, since: { from: 1_006, payments: 2 } });
    const twice = four().tx((w) => w.transferEvent("T", "payer", "holder", "p1"));
    expect(pick(twice)).toMatchObject({ problem: { code: "repeated" }, since: null });
    // One contract can send the same encrypted 0 twice. The period after it stays usable (P6-C1).
    expect(pick(twice.transfer("T", "shop", "holder", "p8").transfer("T", "shop", "holder", "p9"))).toMatchObject({ problem: { code: "repeated" }, since: { from: 1_006, payments: 2 } });
    expect(pick(four(), { auditor: A("holder") }).problem?.code).toBe("yourself");
  });

  it("asking for 15 blocks at once finds the same blocks as asking for one", async () => {
    const times = Array.from({ length: 5_000 }, (_, i) => 1_000 + Math.floor(i / 3) * 2); // three blocks share a second
    let rounds = 0;
    const at = (width: number) => blocksAt([1_000n, 1_001n, 2_000n, 3_333n, 4_332n], async (b) => (rounds++, times[b - 100]!), 100, 5_099, width);
    const one = await at(1);
    const before = rounds;
    expect(await at(15)).toEqual(one);
    expect(before).toBeLessThan(80);
    expect(one.get(2_000n)).toBe(100 + 1_500);
  });
});

describe("payments of an account (P5-E1)", () => {
  it("lists the newest first, with side and other account, and never an amount", () => {
    const s = reduce(four().transfer("T", "holder", "shop", "out").transfer("T", "0", "holder", "mint").transfer("T", "holder", "0", "burn").events);
    const p = paymentsOf(s, A("holder").toUpperCase().replace("0X", "0x"));
    expect(p.map((x) => x.kind)).toEqual(["burned", "minted", "sent", "received", "received", "received", "received"]);
    expect(p[2]).toMatchObject({ other: A("shop"), token: A("T"), amount: H("out"), block: 1_005 });
    expect(new Set(p.map((x) => x.id)).size).toBe(7);
  });
  it("counts what an account may read, also as a delegate, and nothing after the delegation ended", () => {
    const w = four().tx((x) => x.allow("holder", "auditor", "p1")).tx((x) => x.delegate("holder", "helper", "T", FOREVER)).tx((x) => x.delegate("holder", "soon", "*", BigInt(NOW)));
    const count = (w: World, who: string, at = NOW - 1) => {
      const s = reduce(w.events);
      return paymentsOf(s, A("holder")).filter((p) => mayRead(s, A(who), p, at)).length;
    };
    expect(["holder", "auditor", "helper", "soon", "stranger"].map((a) => count(w, a))).toEqual([4, 1, 4, 4, 0]);
    expect(count(w, "soon", NOW)).toBe(0); // over in the second it expires
    expect(count(w.tx((x) => x.delegate("holder", "helper", "T", 0n)), "helper")).toBe(0);
  });
  it("knows how each account would ask", () => {
    const s = reduce(four().tx((w) => w.allow("holder", "auditor", "p1")).events);
    expect(wayToRead(s, A("holder"), A("holder"), H("p1"))).toBe("as the holder");
    expect(wayToRead(s, A("holder"), A("auditor"), H("p1"))).toBe("with its own access");
    expect(wayToRead(s, A("holder"), A("auditor"), H("p2"))).toBe("as a delegate");
  });
});

describe("who refused (P5-E2)", () => {
  const err = (name: string, message: string, more: object = {}) => Object.assign(new Error(message), { name, ...more });
  it.each([
    // real messages from reports/p4-fix.json and reports/p3-disclosure.json
    [err("DelegationNotFoundError", "No active delegation from 0xcA7fAac5727a6c5D92ED7cd40D4c7d3B469eFDd1 to 0x73ABbFE9E6289554769F138eDa632AF6487507a7 for 0xbD875FBC6048461f703691793049Da082CeF9e78"), /SDK's check/, /no active permission/],
    [err("NotEntitledError", "Account 0xEd5651EA8cD34e65CC74f8757C61176766E2a14e is not entitled to decrypt encrypted value 0x538b on contract 0xbD87."), /SDK's check/, /0xEd56…a14e/],
    [err("DecryptionFailedError", "Failed to decrypt", { cause: err("RelayerError", '{"status":"failed","error":{"label":"not_allowed_on_host_acl","message":"Not allowed on host ACL: ACL check failed for 1 handle(s)"}}') }), /Zama's relayer/, /no access/],
    [err("DecryptionFailedError", "Failed to decrypt delegated encrypted values", { cause: err("Error", "Delegate 0x55b8d5B618F3Df7A81B68CBcb7E2D822e6156b3a is not delegated by 0x388530C05b1F45Bd4C2669C12e58b4db3e0Be17D to user decrypt handle 0x0004c2c4!") }), /SDK's check/, /as the holder's delegate/],
    [err("DecryptionFailedError", "Failed", { cause: err("Error", "Dapp contract 0x55b8d5B618F3Df7A81B68CBcb7E2D822e6156b3a is not authorized to user decrypt handle 0x0004!") }), /SDK's check/, /does not allow this value/],
    [err("SigningRejectedError", "User rejected"), /your wallet/, /rejected the signature/],
  ])("%s", (e, by, text) => {
    const r = notRead(e);
    expect(r.by).toMatch(by);
    expect(r.text).toMatch(text);
  });
  it.each([
    [err("DelegationNotPropagatedError", "HTTP 500"), /Try again in a moment/],
    [err("RelayerRequestFailedError", "Too Many Requests", { statusCode: 429 }), /busy.*not a refusal/],
    [err("DecryptionFailedError", "Failed", { cause: err("TypeError", "Failed to fetch") }), /not a refusal/],
    [err("TooLate", "no answer"), /did not answer in time.*not a refusal/],
    ["something odd", /not a refusal/],
  ])("%s is never called a refusal", (e, text) => {
    const r = notRead(e);
    expect(r.by).toBeNull();
    expect(r.title).not.toMatch(/refused/i);
    expect(r.text).toMatch(text);
  });
});
