import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { stats } from "../commands/stats.js";
import type { Labels } from "../lib/labels.js";
import { A, encode, FOREVER, meta, tapeOf, World } from "./world.js";

const NEVER = 2 ** 48 - 1;
const w = new World()
  // a: operator without expiry and a delegate; b: operator that ends, ex-auditor on an amount
  .transfer("T", "payer", "a", "1")
  .tx((x) => x.operator("T", "a", "op", NEVER))
  .tx((x) => x.delegate("a", "bob", "T", FOREVER))
  .transfer("T", "payer", "b", "2")
  .tx((x) => x.operator("T", "b", "op", 2_000_000))
  .tx((x) => x.allow("b", "auditor", "2"))
  // c: its operator has expired, its delegation was revoked
  .transfer("T", "payer", "c", "3")
  .tx((x) => x.operator("T", "c", "op", 5))
  .tx((x) => x.delegate("c", "bob", "T", FOREVER))
  .tx((x) => x.delegate("c", "bob", "T", 0n))
  // ours, a contract, and a wallet that only has an app value
  .transfer("T", "payer", "ours", "4")
  .tx((x) => x.operator("T", "ours", "op", NEVER))
  .transfer("T", "payer", "pool", "5")
  .tx((x) => x.allow("App", "d", "6"));
const labels = { [A("ours")]: { name: "Ours", note: "our own test wallet" }, [A("payer")]: { name: "Payer", note: "seeded demo" } } as Labels;

const m = meta(["T", "pool", "App"]);
const run = (x: World, contracts = m) => stats(tapeOf(x.events.map(encode), x.block, contracts), labels);

it("counts each kind of exposure once per wallet, without contracts and without our own (P3-A6)", () => {
  const r = run(w);
  expect(r.wallets).toBe(3);
  const n = Object.fromEntries(Object.entries(r.with).map(([k, v]) => [k, v.wallets]));
  expect(n).toEqual({ activeOperator: 2, operatorWithoutExpiry: 1, activeDelegate: 1, readerOfTransfersOrBalances: 2, readerOfTheCurrentBalance: 1 });
  expect(r.leftOut).toEqual({ ourOwn: 2, contracts: 1 });
  expect(r.conclusion).toMatch(/^Testnet data: of 3 wallets/);
});

describe("P4-A2: how concentrated each number is", () => {
  // boss funds App, App pays x1 to x3 and shares the amounts with boss; x4 gave an auditor access; x5 has nothing.
  const y = new World().transfer("T", "boss", "App", "fund");
  for (const h of ["x1", "x2", "x3"]) y.transfer("T", "App", h, `to-${h}`, (z) => z.allow("App", "boss", `to-${h}`));
  y.tx((z) => z.allow("x3", "auditor", "to-x3"));
  y.transfer("T", "App", "x4", "to-x4").tx((z) => z.allow("x4", "auditor", "to-x4")).transfer("T", "App", "x5", "to-x5");
  for (const h of ["x1", "x2"]) y.tx((z) => z.operator("T", h, "App", NEVER));
  const r = run(y);

  it("names the accounts behind a number and how often one is the only one", () => {
    expect(r.with.readerOfTransfersOrBalances).toMatchObject({
      wallets: 4,
      accounts: { wallets: 2, contracts: 0 },
      top: [
        { account: getAddress(A("boss")), kind: "wallet", wallets: 3, onlyOneIn: 2 },
        { account: getAddress(A("auditor")), kind: "wallet", wallets: 2, onlyOneIn: 1 },
      ],
      onlyFromTheTopFour: { accounts: 2, wallets: 3 },
    });
    expect(r.with.activeOperator).toMatchObject({ wallets: 2, accounts: { wallets: 0, contracts: 1 }, onlyFromTheTopFour: { accounts: 1, wallets: 2 } });
  });

  it("counts the wallets whose only readers are probable payers apart", () => {
    expect(r.probablePayers).toEqual({ onlyReaders: 2, alsoOthers: 1, accounts: 1 });
  });

  it("never gives the share of reviewed readers without that context", () => {
    expect(r.conclusion).toContain("of 4 (");
    expect(r.conclusion).toContain("In 3 of these 4, the only such reader is one of the same 2 accounts.");
    expect(r.conclusion).toContain("In 2, every such reader is probably the payer behind an app. Without them, 2 (");
  });
});
