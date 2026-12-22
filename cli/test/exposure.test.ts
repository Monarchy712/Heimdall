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
    expect(x.summary.conclusion).toBe("Nothing needs review: only you, your tokens and the other side of each transfer have access.");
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
    expect(x.summary).toMatchObject({ needReview: 4, canMove: 0, canRead: 4 });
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
    expect(x.summary.conclusion).toBe("Nothing needs review: only you, your tokens and the other side of each transfer have access. 1 of your amounts is public.");
  });

  it("says so when the address has no history", () => {
    expect(map(new World()).summary.conclusion).toBe("This address has no confidential token history on this chain.");
  });
});
