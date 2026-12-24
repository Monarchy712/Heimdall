import { existsSync, readFileSync } from "node:fs";
import { decodeFunctionData, getAddress, toFunctionSelector, type Abi } from "viem";
import { describe, expect, it } from "vitest";
import { afterText, fixPlan, KEEP_EXPOSED, refuseFix, waysOf, type Finding, type Now } from "../core/fix.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { ACL_ABI, OBSERVER_ABI, TOKEN_ABI_V1, TOKEN_ABI_V2, UNLIMITED } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import { A, FOREVER, meta, World } from "./world.js";

const NOW = 2_000_000_000;
const NEVER = 2 ** 48 - 1;
const up = (n: string) => getAddress(A(n));
const map = (w: World) => exposure(reduce(w.events), A("holder"), NOW, meta(["T", "L", "app", "engine"], ["T", "L"]));
const plan = (w: World) => fixPlan(map(w));
const of = (w: World, who: string) => plan(w).findings.filter((f) => f.account === up(who));
const paid = () => new World().transfer("T", "payer", "holder", "a1").transfer("T", "holder", "shop", "a2");

describe("fix plan: what can be ended (C2)", () => {
  it("ends an operator with an expiry of 0, in the token's own layout", () => {
    const w = paid().transfer("L", "payer", "holder", "l1").tx((x) => x.operator("T", "holder", "op", NEVER)).tx((x) => x.operator("L", "holder", "bot", NEVER, "limit"));
    const [op] = of(w, "op");
    expect(op).toMatchObject({ group: "you can end this", call: { chainId: 97, to: up("T"), text: `End the right of ${up("op")} to move your T (${up("T")}).` } });
    expect(decodeFunctionData({ abi: TOKEN_ABI_V1, data: op!.call!.data })).toEqual({ functionName: "setOperator", args: [up("op"), 0] });
    const [bot] = of(w, "bot");
    expect(bot!.what).toContain("up to an encrypted limit");
    expect(decodeFunctionData({ abi: TOKEN_ABI_V2, data: bot!.call!.data })).toEqual({ functionName: "setOperator", args: [up("bot"), 0, UNLIMITED, "0x"] });
  });

  it("revokes a delegation on the ACL, with the wildcard address for every contract", () => {
    const w = paid().tx((x) => x.delegate("holder", "bob", "T", FOREVER)).tx((x) => x.delegate("holder", "eve", "*", FOREVER));
    for (const [who, contract] of [["bob", up("T")], ["eve", WILDCARD]] as const) {
      const [f] = of(w, who);
      expect(f!.group).toBe("you can end this");
      expect(f!.call!.to).toBe(CHAIN.acl);
      expect(decodeFunctionData({ abi: ACL_ABI, data: f!.call!.data })).toEqual({ functionName: "revokeDelegationForUserDecryption", args: [up(who), contract] });
    }
  });

  it("removes an observer, and keeps what it already got apart from that", () => {
    const w = new World().tx((x) => x.observer("T", "holder", "0", "watcher")).transfer("T", "payer", "holder", "a1", (x) => x.allow("T", "watcher", "holder:a1").allow("T", "watcher", "a1"));
    const [end, kept] = of(w, "watcher");
    expect(end).toMatchObject({ group: "you can end this", stillAfter: ["read 1 amount and 1 balance for good, your current T balance included"] });
    expect(decodeFunctionData({ abi: OBSERVER_ABI, data: end!.call!.data })).toEqual({ functionName: "setObserver", args: [up("holder"), "0x0000000000000000000000000000000000000000"] });
    expect(kept).toMatchObject({ group: "cannot be undone", call: null });
  });
});

describe("fix plan: permissions given before the first payment (P5-A1)", () => {
  it("ends an operator on a token that never arrived, and says that anyone can claim such a thing", () => {
    const w = new World().tx((x) => x.operator("T", "holder", "op", NEVER));
    expect(plan(w).conclusion).toMatch(/^1 finding: 1 you can end\./);
    const [f] = of(w, "op");
    expect(f).toMatchObject({ group: "you can end this", what: "Can move any T you receive later, with no expiry.", stillAfter: [], call: { to: up("T") } });
    expect(f!.helps.join(" ")).toMatch(/Any contract can say this about your address/);
    expect(decodeFunctionData({ abi: TOKEN_ABI_V1, data: f!.call!.data })).toEqual({ functionName: "setOperator", args: [up("op"), 0] });
  });
  it("ends an observer set before any token arrived", () => {
    const [f] = of(new World().tx((x) => x.observer("T", "holder", "0", "watcher")), "watcher");
    expect(f).toMatchObject({ group: "you can end this", call: { to: up("T") } });
    expect(f!.what).toBe("Will read every T payment and balance you receive later, as your observer.");
  });
  it("lists an early permission among what an account can still do", () => {
    const w = paid().tx((x) => x.operator("L", "holder", "op", NEVER)).tx((x) => x.operator("T", "holder", "op", NEVER));
    expect(of(w, "op").find((f) => f.call!.to === up("T"))!.stillAfter).toEqual(["move any L you receive later, as your operator with no expiry"]);
  });
});

describe("fix plan: what the holder cannot end (C2)", () => {
  it.each([
    ["a token-level reader", "tokenwide", (w: World) => w.tx((x) => x.delegate("T", "tokenwide", "*", FOREVER)), "only someone else can", /Only the contract of T itself can end this, if its code has a function for it/],
    ["a delegate of another reader", "accountant", (w: World) => w.tx((x) => x.delegate("payer", "accountant", "T", FOREVER)), "only someone else can", new RegExp(`Only ${up("payer")} can end this`)],
    ["a direct grant", "friend", (w: World) => w.tx((x) => x.allow("holder", "friend", "a1")), "cannot be undone", /Do not give this account access to single payments again/],
    ["a re-share", "third", (w: World) => w.tx((x) => x.allow("payer", "third", "a1")), "cannot be undone", /can share everything else it can read/],
    ["a contract that helped itself", "engine", (w: World) => w.tx((x) => x.allow("engine", "engine", "a1")), "cannot be undone", /each time you use it/],
    ["an old observer", "watcher", (w: World) => w.tx((x) => x.observer("T", "holder", "0", "watcher")).tx((x) => x.allow("T", "watcher", "holder:a2")).tx((x) => x.observer("T", "holder", "watcher", "0")), "cannot be undone", /gets nothing new this way/],
    ["a probable payer", "boss", (w: World) => w.transfer("T", "boss", "app", "fund").transfer("T", "app", "holder", "pay", (x) => x.allow("app", "boss", "pay")), "cannot be undone", /it set the amount itself/],
  ])("%s", (_what, who, change, group, text) => {
    const [f, ...rest] = of(change(paid()), who);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ group, call: null });
    expect(f!.helps.join(" ")).toMatch(text);
  });

  it("a public amount", () => {
    const f = plan(paid().tx((x) => x.open("holder", "a1"))).findings.find((x) => x.account === "everyone")!;
    expect(f).toMatchObject({ group: "cannot be undone", call: null, what: "Everyone can read 1 amount. You made it public." });
  });

  it("no text about a permanent grant says that it can be ended, removed or fixed", () => {
    const w = paid().tx((x) => x.allow("holder", "friend", "a1")).tx((x) => x.allow("payer", "third", "a1")).tx((x) => x.open("holder", "a2"));
    for (const f of plan(w).findings.filter((x) => x.group === "cannot be undone")) {
      expect(f.call).toBeNull();
      expect([f.what, ...f.helps].join(" ")).not.toMatch(/you can (end|undo|remove|revoke)|fixed|protects? (old|past|these)/i);
      if (f.account !== "everyone") expect(f.helps[0]).toBe("This access cannot be taken back, by you or by anyone. Only new payments can be protected.");
    }
  });

  it("covers every account that the scan wants reviewed, and says so in one line", () => {
    const w = paid()
      .tx((x) => x.operator("T", "holder", "op", NEVER))
      .tx((x) => x.delegate("holder", "bob", "T", FOREVER))
      .tx((x) => x.delegate("T", "tokenwide", "*", FOREVER))
      .tx((x) => x.delegate("payer", "accountant", "T", FOREVER))
      .tx((x) => x.allow("holder", "friend", "a1"));
    const e = map(w);
    const p = fixPlan(e);
    expect(new Set(p.findings.map((f) => f.account)).size).toBe(e.summary.needReview);
    expect(p.conclusion).toBe("5 findings: 2 you can end, 2 only someone else can end, 1 that cannot be undone. Ending access protects new payments. It does not make anyone forget an amount.");
    expect(new Set(p.findings.map((f) => f.id)).size).toBe(5);
    expect(fixPlan(e)).toEqual(p);
    expect(plan(paid()).conclusion).toBe("There is nothing to fix.");
  });
});

describe("what an account can still do (C3)", () => {
  /** bob: a delegation for one token, a wildcard, a permanent grant, a role as operator, and he paid once. */
  const bob = () =>
    paid()
      .transfer("T", "bob", "holder", "a3")
      .tx((x) => x.delegate("holder", "bob", "T", FOREVER))
      .tx((x) => x.delegate("holder", "bob", "*", FOREVER))
      .tx((x) => x.allow("holder", "bob", "a1"))
      .tx((x) => x.operator("T", "holder", "bob", NEVER));
  const text = {
    one: "decrypt everything you can read on T, new payments included, as your delegate with no expiry (3 amounts and 3 balances so far)",
    all: "decrypt everything you can read on every contract, new payments included, as your delegate with no expiry (3 amounts and 3 balances so far)",
    move: "move your T as your operator, with no expiry",
    other: "read 1 amount for good, as the other side of your payments",
    grant: "read 1 amount for good",
  };

  it("lists every other way, before the fix and after it", () => {
    const f = of(bob(), "bob");
    const by = (what: RegExp) => f.find((x) => what.test(x.what))!;
    expect(by(/on T,/).stillAfter).toEqual([text.move, text.all, text.other, text.grant]);
    expect(by(/on every contract,/).stillAfter).toEqual([text.move, text.one, text.other, text.grant]);
    expect(by(/^Can move/).stillAfter).toEqual([text.one, text.all, text.other, text.grant]);
  });

  it("ending the delegation for one contract does not end the wildcard", () => {
    const f = of(bob(), "bob").find((x) => /on T,/.test(x.what))!;
    const after = map(bob().tx((x) => x.delegate("holder", "bob", "T", 0n)));
    const r = afterText(f, after);
    expect(r.still).toEqual(f.stillAfter); // the promise before the fix is what a scan after it finds
    expect(r.text).toMatch(/^This permission is over, but 0x\w+ can still do 4 things: /);
    expect(r.text).toContain(text.all);
    expect(r.text).toContain("Amounts it has already decrypted stay known to it");
  });

  it("an operator that had a limit can still read that limit", () => {
    const w = new World().transfer("L", "payer", "holder", "l1").tx((x) => x.allow("L", "holder", "limit").allow("L", "bot", "limit").operator("L", "holder", "bot", NEVER, "limit"));
    expect(of(w, "bot")[0]!.stillAfter).toEqual(["read 1 app value for good, as the operator whose encrypted limit it was"]);
  });

  it("only when every way is gone does it say that no other way was found, and never the bare word fixed", () => {
    const w = () => paid().tx((x) => x.delegate("holder", "eve", "*", FOREVER));
    const [f] = of(w(), "eve");
    expect(f!.stillAfter).toEqual([]);
    const r = afterText(f!, map(w().tx((x) => x.delegate("holder", "eve", "*", 0n))));
    expect(r).toMatchObject({ still: [] });
    expect(r.text).toMatch(/we found no other way .* Amounts it has already decrypted stay known to it/);
    expect(r.text).not.toMatch(/fixed/i);
  });

  it("knows a token-level reader and a delegate of the other side too", () => {
    const w = paid().tx((x) => x.delegate("holder", "eve", "T", FOREVER)).tx((x) => x.delegate("T", "eve", "*", FOREVER)).tx((x) => x.delegate("payer", "eve", "T", FOREVER));
    const mine = of(w, "eve").find((x) => x.call)!;
    expect(mine.stillAfter).toEqual(["read every amount in T, new payments included, because the token lets it", `read 1 amount of yours, because ${up("payer")} can and lets it`]);
    expect(waysOf(map(w)).filter((x) => x.account === up("eve"))).toHaveLength(3);
  });
});

describe("guards before sending (C4)", () => {
  const w = paid().tx((x) => x.delegate("holder", "bob", "T", FOREVER)).tx((x) => x.allow("holder", "friend", "a1"));
  const [ok] = of(w, "bob");
  const now: Now = { chainId: 97, signer: A("holder"), block: 5_000, active: true, changedInBlock: 1_003, pending: 0 };
  const refuse = (change: Partial<Now>, f: Finding | undefined = ok, holder: string = up("holder")) => refuseFix(f, holder, { ...now, ...change });

  it("lets a correct fix through", () => expect(refuse({})).toBeNull());
  it("refuses any chain but 97", () => expect(refuse({ chainId: 56 })).toMatch(/chain 56.*only sends on BNB Chain testnet/));
  it("refuses a signer that is not the holder", () => expect(refuse({ signer: A("bob") })).toMatch(/only the holder/));
  it("refuses a finding that the scan no longer has", () => expect(refuseFix(undefined, up("holder"), now)).toMatch(/not in the current scan/));
  it("refuses a finding that is over on the chain", () => expect(refuse({ active: false })).toMatch(/already over/));
  it("refuses the SHOWCASE treasury, however it is written", () => {
    for (const a of [KEEP_EXPOSED[0]!, getAddress(KEEP_EXPOSED[0]!)]) expect(refuse({ signer: a }, ok, a)).toMatch(/stays exposed on purpose/);
  });
  it("refuses a second change to a delegation in one block", () => {
    expect(refuse({ changedInBlock: 5_000 })).toMatch(/one change per block/);
    expect(refuse({ changedInBlock: 4_999 })).toBeNull();
    expect(refuse({ changedInBlock: null })).toBeNull();
  });
  it("refuses while another transaction of the wallet is waiting", () => expect(refuse({ pending: 1 })).toMatch(/still waiting/));
  it("refuses a finding that has no call", () => expect(refuse({}, of(w, "friend")[0])).toMatch(/Nothing can be sent.*cannot be undone/));
  it("SHOWCASE in the code is the SHOWCASE in data/seed.json", () => {
    const s = JSON.parse(readFileSync("data/seed.json", "utf8")) as Record<string, { address: string }>;
    expect(KEEP_EXPOSED).toEqual([(s.showcase ?? s.SHOWCASE)!.address.toLowerCase()]);
  });
});

/** The calls must be the ones the contracts really have. */
describe.skipIf(!existsSync("out/ERC7984.sol"))("compared with the compiled contracts", () => {
  const abiOf = (path: string) => (JSON.parse(readFileSync(path, "utf8")) as { abi: Abi }).abi.filter((x) => x.type === "function").map((x) => toFunctionSelector(x));
  it("uses setOperator of both layouts", () => {
    const w = paid().transfer("L", "payer", "holder", "l1").tx((x) => x.operator("T", "holder", "op", NEVER)).tx((x) => x.operator("L", "holder", "bot", NEVER, "limit"));
    expect(abiOf("out/DemoToken.sol/DemoToken.json")).toContain(of(w, "op")[0]!.call!.data.slice(0, 10));
    expect(abiOf("out/DemoLimitToken.sol/DemoLimitToken.json")).toContain(of(w, "bot")[0]!.call!.data.slice(0, 10));
  });
});
