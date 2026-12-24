import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { getAddress } from "viem";
import { CHAIN } from "../lib/chains.js";
import { A, FOREVER, meta, World } from "./world.js";

const NOW = 2_000_000_000;
const up = (n: string) => getAddress(A(n));
const map = (w: World, contracts = ["T", "app", "engine", "fake"], tokens = ["T"]) => exposure(reduce(w.events), A("holder"), NOW, meta(contracts, tokens));
const reviewed = (x: ReturnType<typeof map>) => x.permanentAccess.filter((r) => r.level === "REVIEW");

describe("exposure map", () => {
  it("expects only the holder, the token and the other side of each transfer", () => {
    const x = map(new World().transfer("T", "payer", "holder", "a1").transfer("T", "holder", "shop", "a2"));
    expect(x.tokens).toEqual([{ token: up("T"), symbol: "T", amounts: 2, balances: 2, observer: null }]);
    expect(reviewed(x)).toEqual([]);
    expect(x.permanentAccess.map((r) => r.roles[0]).sort()).toEqual(["other side of a transfer", "other side of a transfer", "token"]);
    expect(x.summary.conclusion).toBe("Nothing needs review: only you, each token for its own values, the other side of each transfer and the apps you used have access.");
    expect(x.tokenLevelReaders).toEqual([{ token: up("T"), symbol: "T", readers: [] }]);
  });

  it("flags the other side of one transfer when it can read another", () => {
    const x = map(new World().transfer("T", "payer", "holder", "a1").transfer("T", "holder", "shop", "a2").tx((w) => w.allow("holder", "shop", "a1")));
    expect(reviewed(x)).toEqual([expect.objectContaining({ account: up("shop"), expected: { amounts: 1, balances: 0, appValues: 0 }, review: { amounts: 1, balances: 0, appValues: 0 } })]);
    expect(reviewed(x)[0]!.reasons[0]!.text).toBe("You gave it permanent access to 1 amount. This cannot be undone.");
  });

  it("lists active operators with expiry and limit, and never says a limited one can take everything", () => {
    const x = map(
      new World()
        .transfer("T", "payer", "holder", "a1")
        .tx((w) => w.operator("T", "holder", "forever", 2 ** 48 - 1))
        .tx((w) => w.operator("T", "holder", "limited", NOW + 60, "cap"))
        .tx((w) => w.operator("T", "holder", "exactly-now", NOW))
        .tx((w) => w.operator("T", "holder", "expired", NOW - 1))
        .tx((w) => w.operator("junk", "holder", "spam", 2 ** 48 - 1)),
    );
    const by = Object.fromEntries(x.canMove.map((m) => [m.account, m.reason]));
    expect(by[up("forever")]).toBe("Can move any amount of your T, with no expiry.");
    expect(by[up("limited")]).toMatch(/^Can move up to an encrypted limit of your T until 2033/);
    expect(by[up("limited")]).not.toMatch(/any amount/);
    expect(Object.keys(by)).toHaveLength(3);
    expect(x.notCounted).toMatchObject({ expiredOperators: 1 });
    expect(x.canMoveLater.map((m) => m.account)).toEqual([up("spam")]);
  });

  it("expects an operator to read its own limit, and nobody else's (P3-C2)", () => {
    const limit = (w: World, handle: string, who = "limited") => w.allow("T", "T", handle).allow("T", "holder", handle).allow("T", who, handle).operator("T", "holder", who, NOW + 60, handle);
    const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => limit(x, "cap")).tx((x) => limit(x, "cap after a move"));
    const x = map(w);
    expect(reviewed(x)).toEqual([]);
    expect(x.permanentAccess.find((r) => r.account === up("limited"))).toMatchObject({ level: "EXPECTED", roles: ["an operator, for its own limit"], expected: { amounts: 0, balances: 0, appValues: 2 } });
    expect(x.apps).toEqual([]);
    expect(reviewed(map(w.tx((x) => x.allow("holder", "friend", "cap")))).map((r) => r.account)).toEqual([up("friend")]);
    // A fake token cannot call a real amount a limit to make its reader look normal.
    const fake = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.allow("holder", "spy", "a1").operator("fake", "holder", "spy", NOW + 60, "a1"));
    expect(reviewed(map(fake)).map((r) => r.account)).toEqual([up("spy")]);
  });

  it("finds one-contract, wildcard, token-level and second-hand delegates, and ignores ended ones", () => {
    const x = map(
      new World()
        .transfer("T", "payer", "holder", "a1")
        .tx((w) => w.delegate("holder", "one", "T", BigInt(NOW + 9)))
        .tx((w) => w.delegate("holder", "all", "*", FOREVER))
        .tx((w) => w.delegate("holder", "gone", "T", BigInt(NOW + 9)))
        .tx((w) => w.delegate("holder", "gone", "T", 0n))
        .tx((w) => w.delegate("holder", "exactly-now", "T", BigInt(NOW)))
        .tx((w) => w.delegate("T", "tokenwide", "*", FOREVER))
        .tx((w) => w.delegate("payer", "accountant", "T", FOREVER))
        .tx((w) => w.delegate("stranger", "nobody", "*", FOREVER)),
    );
    expect(x.delegates.map((d) => [d.account, d.scope]).sort()).toEqual([[up("one"), "T"], [up("all"), "every contract"]].sort());
    expect(x.tokenLevelReaders[0]!.readers.map((d) => d.account)).toEqual([up("tokenwide")]);
    expect(x.tokenLevelReaders[0]!.readers[0]!.reason).toContain("Only the token's owner can end this");
    expect(x.delegatesOfOthers).toEqual([expect.objectContaining({ account: up("accountant"), count: { amounts: 1, balances: 0, appValues: 0 } })]);
    expect(x.notCounted.endedDelegations).toBe(2); // the revoked one, and the one that expires this very second
    expect(x.summary).toMatchObject({ needReview: 4, canMove: 0, canReadPayments: 4, canReadCurrentBalance: 3 });
  });

  it("reports an ex-observer as leftover access, with the block it ended", () => {
    const w = new World()
      .tx((w) => w.observer("T", "holder", "0", "watcher"))
      .transfer("T", "payer", "holder", "a1", (w) => w.allow("T", "watcher", "holder:a1").allow("T", "watcher", "a1"))
      .tx((w) => w.observer("T", "holder", "watcher", "0"));
    const r = reviewed(map(w))[0]!;
    expect(r.reasons[0]).toMatchObject({ code: "past-observer", count: { amounts: 1, balances: 1 } });
    expect(r.reasons[0]!.text).toContain(`until block ${w.block}`);
    expect(r.currentBalanceOf).toEqual(["T"]);
  });

  it("shows a contract that granted itself access to an app value (the 19 missed grants)", () => {
    const x = map(new World().tx((w) => w.allow("engine", "engine", "v").allow("app", "app", "v").allow("app", "holder", "v")));
    expect(x.apps).toEqual([{ app: up("app"), kind: "contract", yours: 1, shared: 0 }]);
    expect(reviewed(x)).toEqual([expect.objectContaining({ account: up("engine"), review: { amounts: 0, balances: 0, appValues: 1 } })]);
    expect(reviewed(x)[0]!.reasons[0]!.code).toBe("self-grant");
  });

  it("does not treat a value shared with the holder as the holder's own", () => {
    const x = map(new World().tx((w) => w.allow("app", "app", "v").allow("app", "owner", "v").allow("app", "holder", "v")));
    expect(x.apps).toEqual([{ app: up("app"), kind: "contract", yours: 0, shared: 1 }]);
    expect(x.summary.needReview).toBe(0);
  });

  it("is not fooled by a fake token that names a real amount in its own transfer event", () => {
    const later = new World()
      .transfer("T", "payer", "holder", "a1")
      .tx((w) => w.allow("payer", "thief", "a1"))
      .tx((w) => w.allow("fake", "fake", "a1").allow("fake", "holder", "a1").transferEvent("fake", "thief", "holder", "a1"));
    // The holder got this value in an earlier block, so the second contract cannot say what it is (P7-F).
    expect(reviewed(map(later)).map((x) => x.account).sort()).toEqual([up("fake"), up("thief")].sort());
    expect(map(later).tokens.map((t) => [t.token, t.amounts])).toEqual([[up("T"), 1]]);
    // In the same block, two contracts say that this value was their transfer, and nobody can tell which one lies. So nobody
    // is excused by only one of them: the thief is listed, and so is the payer (P6-C2).
    const together = new World().tx((w) =>
      w.allow("T", "T", "b").allow("T", "holder", "b").allow("T", "payer", "a1").allow("T", "holder", "a1").allow("T", "T", "a1").transferEvent("T", "payer", "holder", "a1")
        .allow("payer", "thief", "a1").allow("fake", "fake", "a1").allow("fake", "holder", "a1").transferEvent("fake", "thief", "holder", "a1"));
    const r = reviewed(map(together));
    expect(r.map((x) => x.account).sort()).toEqual([up("fake"), up("payer"), up("thief")].sort());
    expect(r.every((x) => x.roles.length === 0)).toBe(true);
    expect(map(together).tokens.map((t) => [t.token, t.amounts])).toEqual([[up("T"), 1], [up("fake"), 1]].sort());
  });

  it("counts public amounts and transfers the ACL has never seen, without calling them readable", () => {
    const x = map(new World().transfer("T", "holder", "0", "burn", (w) => w.open("T", "burn")).tx((w) => w.transferEvent("T", "x", "holder", "ghost")));
    expect(x.public.count.amounts).toBe(1);
    expect(x.public.reasons[0]!.text).toBe("Unwrapping or burning T publishes the amount.");
    expect(x.notCounted.transfersWithAmountsUnknownToTheAcl).toBe(1);
    expect(x.summary.conclusion).toBe("Nothing needs review: only you, each token for its own values, the other side of each transfer and the apps you used have access. Public for everyone: 1 transfer amount.");
  });

  it("says so when the address has no history", () => {
    expect(map(new World()).summary.conclusion).toBe("This address has no confidential token history on this chain.");
  });

  it("A1: a contract that sent one fake transfer is still reviewed for a real amount it can read", () => {
    const attack = new World().transfer("T", "payer", "holder", "a1").tx((w) => w.allow("fake", "fake", "a1"));
    const before = map(attack, undefined, ["T", "fake"]);
    expect(before.summary.needReview).toBe(1);
    const after = map(attack.transfer("fake", "thief", "holder", "junk"), undefined, ["T", "fake"]);
    const r = reviewed(after).find((x) => x.account === up("fake"));
    expect(r).toMatchObject({ review: { amounts: 1, balances: 0, appValues: 0 }, expected: { amounts: 1, balances: 1, appValues: 0 }, roles: ["token"] });
    expect(r!.reasons[0]!.text).toBe("It is the contract of another token you have used or received (fake), and it can read 1 amount. That is normal if you used the two together. If you do not know this token, look closer.");
    expect(r!.reasons[0]!.code).toBe("self-grant");
    expect(after.summary.conclusion).toBe("1 account needs review: 1 can read some of your transfers or balances.");
  });

  it("A3: an account that reads only app values is never said to read your transfers or balances", () => {
    const x = map(new World().transfer("T", "payer", "holder", "a1").tx((w) => w.allow("engine", "engine", "v").allow("app", "app", "v").allow("app", "holder", "v")));
    expect(x.summary).toMatchObject({ canReadPayments: 0, canReadCurrentBalance: 0, canReadOnlyAppValues: 1 });
    expect(x.summary.conclusion).toBe("1 account needs review: 1 can read only values that apps made for you, none of them known to be a transfer or a balance.");
  });

  it("A3: counts transfers and balances, the current balance and app values apart", () => {
    const x = map(
      new World()
        .transfer("T", "payer", "holder", "a1", (w) => w.allow("T", "old-reader", "holder:a1"))
        .transfer("T", "payer", "holder", "a2")
        .tx((w) => w.allow("holder", "auditor", "holder:a2"))
        .tx((w) => w.allow("engine", "engine", "v").allow("app", "app", "v").allow("app", "holder", "v"))
        .tx((w) => w.delegate("holder", "bob", "T", FOREVER))
        .tx((w) => w.delegate("holder", "later", "app-never-used", FOREVER))
        .tx((w) => w.operator("T", "holder", "op", 2 ** 48 - 1)),
    );
    expect(x.delegates.find((d) => d.account === up("bob"))!.currentBalanceOf).toEqual(["T"]);
    expect(x.summary).toMatchObject({ needReview: 6, canMove: 1, canReadPayments: 3, canReadCurrentBalance: 2, canReadOnlyAppValues: 1, canReadNothingYet: 1 });
    expect(x.summary.conclusion).toBe(
      "6 accounts need review: 1 can move your tokens, 3 can read some of your transfers or balances (2 of them a current balance), 1 can read only values that apps made for you, none of them known to be a transfer or a balance, 1 can read nothing yet but has standing permission.",
    );
  });

  describe("P4-A1: the payer behind an app", () => {
    /** boss sends the token to `app`, which later pays the holder and shares the amount with boss. */
    const paid = (w: World, name: string) => w.transfer("T", "app", "holder", name, (x) => x.allow("app", "boss", name));
    const boss = (w: World) => reviewed(map(w)).find((r) => r.account === up("boss"))!;

    it("says that an account which funded the paying contract first is probably the payer, and still asks for review", () => {
      const r = boss(paid(new World().transfer("T", "boss", "app", "fund"), "pay"));
      expect(r.level).toBe("REVIEW");
      expect(r.reasons).toEqual([expect.objectContaining({ code: "probable-payer", count: { amounts: 1, balances: 0, appValues: 0 }, via: [up("app")] })]);
      expect(r.reasons[0]!.text).toBe(`It put T into the contract that paid you (${up("app")}) before the payment, so it is probably your payer. It can read 1 amount. Anyone can send tokens to a contract, so check that you know it.`);
    });

    it("counts every payment on its own: one made before the money came in is not explained", () => {
      const r = boss(paid(paid(new World(), "p1").transfer("T", "boss", "app", "fund"), "p2"));
      expect(r.reasons.map((x) => [x.code, x.count.amounts]).sort()).toEqual([["probable-payer", 1], ["re-share", 1]]);
    });

    it.each([
      ["it funded the contract only afterwards", () => paid(new World(), "pay").transfer("T", "boss", "app", "fund")],
      ["it sent another token", () => paid(new World().transfer("U", "boss", "app", "fund"), "pay")],
      ["it funded another contract", () => paid(new World().transfer("T", "boss", "engine", "fund"), "pay")],
      ["somebody else funded the contract", () => paid(new World().transfer("T", "other", "app", "fund"), "pay")],
      ["another contract shared the amount", () => new World().transfer("T", "boss", "app", "fund").transfer("T", "app", "holder", "pay", (x) => x.allow("engine", "boss", "pay"))],
      ["the holder made the payment", () => new World().transfer("T", "boss", "app", "fund").transfer("T", "holder", "app", "pay", (x) => x.allow("app", "boss", "pay"))],
      ["the paying account is a wallet", () => new World().transfer("T", "boss", "friend", "fund").transfer("T", "friend", "holder", "pay", (x) => x.allow("friend", "boss", "pay"))],
    ])("keeps the plain reason when %s", (_why, w) => {
      expect(boss(w()).reasons.map((x) => x.code)).toEqual(["re-share"]);
    });

    it("does not explain access to a balance", () => {
      const w = new World().transfer("T", "boss", "app", "fund").transfer("T", "app", "holder", "pay", (x) => x.allow("app", "boss", "holder:pay"));
      expect(boss(w).reasons.map((x) => x.code)).toEqual(["re-share"]);
    });
  });

  describe("P4-A3: values that another account got first", () => {
    const share = (w: World, app: string, ...vs: string[]) => w.tx((x) => vs.forEach((v) => x.allow(app, app, v).allow(app, "owner", v).allow(app, "holder", v)));

    it("names them, never says 'only you', and keeps them out of the count", () => {
      const x = map(share(new World().transfer("T", "payer", "holder", "a1"), "app", "v1", "v2"));
      expect(x.summary).toMatchObject({ needReview: 0, sharedValues: { values: 2, apps: [up("app")], selfGranted: 0 } });
      expect(x.summary.conclusion).toBe(`Nothing needs review among the values known to be yours. You can also read 2 values that 1 app gave to another account first: ${up("app")}. Heimdall cannot tell whose they are, so they are not in the count.`);
      expect(x.summary.conclusion).not.toMatch(/only you/);
    });

    it("adds the line when something needs review too, and shortens a long list of apps", () => {
      const w = new World().transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "op", 2 ** 48 - 1));
      for (const a of ["app", "engine", "fake", "m"]) share(w, a, `v-${a}`);
      const x = map(w, ["T", "app", "engine", "fake", "m"]);
      expect(x.summary.conclusion).toMatch(/^1 account needs review: 1 can move your tokens\. You can also read 4 values that 4 apps gave to another account first: 0x\w+, 0x\w+ and 2 more, listed under "apps"\./);
      expect(x.summary.sharedValues!.apps).toHaveLength(4);
    });

    it("does not say that an address without tokens has no history when it can read such values", () => {
      const x = map(share(new World(), "app", "v1"));
      expect(x.summary.conclusion).toBe(`No transfer or balance on this chain is known to be yours. You can also read 1 value that 1 app gave to another account first: ${up("app")}. Heimdall cannot tell whose it is, so it is not in the count.`);
    });

    it("says so when the address gave itself the access", () => {
      const x = map(new World().transfer("T", "payer", "holder", "a1").tx((w) => w.allow("app", "app", "v").allow("holder", "holder", "v")));
      expect(x.summary.sharedValues).toEqual({ values: 1, apps: [], selfGranted: 1 });
      expect(x.summary.conclusion).toBe("Nothing needs review among the values known to be yours. This address also gave itself access to 1 value. Heimdall cannot tell whose it is, so it is not in the count.");
    });
  });
});

describe("totals disclosed with ScopedDisclosure (P4-C8)", () => {
  const D = CHAIN.disclosureContracts.at(-1)!;
  /** What `disclose` emits: the holder lets the contract read two payments, and the contract gives the total to both. */
  const w = (...more: ((x: World) => unknown)[]) => {
    const x = new World().transfer("T", "payer", "holder", "a1").transfer("T", "payer", "holder", "a2").transfer("T", "payer", "holder", "a3");
    x.tx((y) => y.allow("holder", D, "a1").allow("holder", D, "a2")).tx((y) => y.allow(D, D, "total").allow(D, "holder", "total").allow(D, "auditor", "total"));
    for (const m of more) x.tx(m as never);
    return exposure(reduce(x.events), A("holder"), 2_000_000_000, meta(["T", D], ["T"]));
  };
  it("following Heimdall's own advice creates nothing to review, and the total stays visible", () => {
    const e = w();
    expect(e.summary.needReview).toBe(0);
    expect(e.permanentAccess.find((r) => r.account === up("auditor"))).toMatchObject({ level: "EXPECTED", roles: ["the auditor of a total you disclosed"], expected: { appValues: 1 } });
    expect(e.permanentAccess.find((r) => r.account === getAddress(D))).toMatchObject({ level: "EXPECTED", expected: { amounts: 2 } });
    expect(e.summary.totalsDisclosed).toEqual({ totals: 1, auditors: [up("auditor")] });
    expect(e.summary.conclusion).toMatch(/^Nothing needs review.* You disclosed 1 total to 1 auditor\.$/);
  });
  it("the auditor still needs review for anything else it can read", () => {
    expect(w((x) => x.allow("holder", "auditor", "a3")).permanentAccess.find((r) => r.account === up("auditor"))).toMatchObject({ level: "REVIEW", review: { amounts: 1, appValues: 0 }, expected: { appValues: 1 } });
  });
  it("someone who got the total from the auditor needs review", () => {
    expect(w((x) => x.allow("auditor", "friend", "total")).permanentAccess.find((r) => r.account === up("friend"))).toMatchObject({ level: "REVIEW", reasons: [{ code: "re-share" }] });
  });
  it("any other contract with the same behaviour gets no such trust", () => {
    const x = new World().transfer("T", "payer", "holder", "a1").tx((y) => y.allow("holder", "copy", "a1"));
    expect(exposure(reduce(x.events), A("holder"), 2_000_000_000, meta(["T", "copy"], ["T"])).permanentAccess.find((r) => r.account === up("copy"))).toMatchObject({ level: "REVIEW" });
  });
  it("trusts exactly the contracts that this project deployed", () => {
    const d = JSON.parse(readFileSync("data/deployments.json", "utf8")) as Record<string, { address: string }>;
    expect([...CHAIN.disclosureContracts].sort()).toEqual(Object.entries(d).filter(([k]) => k.startsWith("ScopedDisclosure")).map(([, v]) => v.address).sort());
  });
});

describe("permissions given before the first payment, or on a token that hides its payments (P5-A1)", () => {
  const NEVER = 2 ** 48 - 1;
  const setOperator = (token: string, who: string, limit: string | null = null) => new World().tx((w) => w.operator(token, "holder", who, NEVER, limit));

  it("shows an operator on a token that never reached the holder, in its own words and its own count", () => {
    const x = map(setOperator("T", "op"));
    expect(x.canMove).toEqual([]);
    expect(x.canMoveLater).toEqual([expect.objectContaining({ account: up("op"), token: "T", tokenAddress: up("T"), until: "no expiry", reason: "Can move any T you receive later, with no expiry." })]);
    expect(x.summary).toMatchObject({ needReview: 1, canMove: 0, canMoveLater: 1 });
    expect(x.summary.conclusion).toBe("You hold no confidential token that we know of. 1 account needs review: 1 can move tokens you receive later.");
    const limited = map(setOperator("T", "op", "cap")).canMoveLater[0]!;
    expect(limited.reason).toBe("Can move T you receive later, up to an encrypted limit, with no expiry.");
    expect(limited.reason).not.toMatch(/any/);
  });

  it("counts it apart from an operator that can move tokens today, and drops it when it is over", () => {
    const w = setOperator("L", "later").transfer("T", "payer", "holder", "a1").tx((x) => x.operator("T", "holder", "now", NEVER));
    const x = map(w, ["T", "L"], ["T", "L"]);
    expect(x.summary).toMatchObject({ needReview: 2, canMove: 1, canMoveLater: 1 });
    expect(x.summary.conclusion).toBe("2 accounts need review: 1 can move your tokens, 1 can move tokens you receive later.");
    expect(map(w.tx((y) => y.operator("L", "holder", "later", 0)), ["T", "L"], ["T", "L"]).canMoveLater).toEqual([]);
  });

  it("the first payment makes it an operator that can move tokens today", () => {
    const x = map(setOperator("T", "op").transfer("T", "payer", "holder", "a1"));
    expect(x.canMoveLater).toEqual([]);
    expect(x.canMove.map((m) => m.reason)).toEqual(["Can move any amount of your T, with no expiry."]);
  });

  it("shows an observer set before any token arrives, and one set after the last payment", () => {
    const early = map(new World().tx((w) => w.observer("T", "holder", "0", "watcher")));
    expect(early.observers).toEqual([expect.objectContaining({ account: up("watcher"), token: "T", later: true, reason: "Will read every T payment and balance you receive later, as your observer." })]);
    expect(early.summary).toMatchObject({ needReview: 1, willRead: 1 });
    expect(early.summary.conclusion).toBe("You hold no confidential token that we know of. 1 account needs review: 1 will read every new payment, as your observer.");
    const after = map(new World().transfer("T", "payer", "holder", "a1").tx((w) => w.observer("T", "holder", "0", "watcher")));
    expect(after.observers).toEqual([expect.objectContaining({ account: up("watcher"), later: false, reason: "Reads every new T payment and balance of yours, as your observer." })]);
    expect(after.summary).toMatchObject({ needReview: 1, canReadPayments: 0, willRead: 1 });
  });

  // Three real tokens called ACME: the payment event names the holder, but the token opens only the balance to it.
  const hidden = () => new World().tx((w) => w.allow("T", "T", "b1").allow("T", "holder", "b1").allow("T", "T", "a1").transferEvent("T", "payer", "holder", "a1"));
  it("a token that hides the payment amount from the holder is still a token the holder has", () => {
    const x = map(hidden().tx((w) => w.operator("T", "holder", "op", NEVER)).tx((w) => w.allow("T", "spy", "b1")));
    expect(x.tokens).toEqual([expect.objectContaining({ token: up("T"), amounts: 0, balances: 1 })]);
    expect(x.canMove.map((m) => m.account)).toEqual([up("op")]);
    expect(x.canMoveLater).toEqual([]);
    expect(x.notCounted.transfersTheHolderCannotRead).toBe(1);
    expect(x.summary).toMatchObject({ canReadPayments: 1, canReadCurrentBalance: 1, canReadOnlyAppValues: 0 });
  });

  it("a token that gives values without any payment event: its operator counts, and the text says what is not known", () => {
    const x = map(new World().tx((w) => w.allow("T", "T", "v").allow("T", "holder", "v")).tx((w) => w.operator("T", "holder", "op", NEVER)));
    expect(x.canMoveLater).toEqual([]);
    expect(x.canMove.map((m) => m.reason)).toEqual(["Can move any amount of your T, with no expiry. This token reports no payments to you, so we cannot tell whether you hold any now."]);
    expect(x.summary.canMove).toBe(1);
  });

  it("a contract that only names the holder in an event never becomes a token the holder has", () => {
    const x = map(new World().tx((w) => w.transferEvent("fake", "payer", "holder", "real").operator("fake", "holder", "spy", NEVER)), ["T", "fake"], ["T", "fake"]);
    expect(x.tokens).toEqual([]);
    expect(x.canMove).toEqual([]);
    expect(x.canMoveLater.map((m) => m.account)).toEqual([up("spy")]);
  });

  it("values from an app are not called free of balances, only not known to be one", () => {
    const x = map(new World().transfer("T", "payer", "holder", "a1").tx((w) => w.allow("app", "app", "v").allow("app", "holder", "v").allow("app", "spy", "v")));
    expect(x.summary.conclusion).toContain("1 can read only values that apps made for you, none of them known to be a transfer or a balance");
  });
});
