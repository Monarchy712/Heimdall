import { describe, expect, it } from "vitest";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { getAddress } from "viem";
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
    expect(x.notCounted).toMatchObject({ expiredOperators: 1, operatorsOnTokensNeverHeld: 1 });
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
    const w = new World()
      .transfer("T", "payer", "holder", "a1")
      .tx((w) => w.allow("payer", "thief", "a1"))
      .tx((w) => w.allow("fake", "fake", "a1").allow("fake", "holder", "a1").transferEvent("fake", "thief", "holder", "a1"));
    const r = reviewed(map(w));
    expect(r.map((x) => x.account).sort()).toEqual([up("fake"), up("thief")].sort());
    expect(r.every((x) => x.roles.length === 0)).toBe(true);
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
    expect(x.summary.conclusion).toBe("1 account needs review: 1 can read only values that apps made for you, none of your transfers or balances.");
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
      "6 accounts need review: 1 can move your tokens, 3 can read some of your transfers or balances (2 of them a current balance), 1 can read only values that apps made for you, none of your transfers or balances, 1 can read nothing yet but has standing permission.",
    );
  });
});
