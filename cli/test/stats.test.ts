import { expect, it } from "vitest";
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

it("counts each kind of exposure once per wallet, without contracts and without our own (A6)", () => {
  const r = stats(tapeOf(w.events.map(encode), w.block, meta(["T", "pool", "App"])), labels);
  expect(r.wallets).toBe(3);
  expect(r.with).toEqual({ activeOperator: 2, operatorWithoutExpiry: 1, activeDelegate: 1, readerOfTransfersOrBalances: 2, readerOfTheCurrentBalance: 1 });
  expect(r.leftOut).toEqual({ ourOwn: 2, contracts: 1 });
  expect(r.conclusion).toMatch(/^Testnet data: of 3 wallets/);
});
