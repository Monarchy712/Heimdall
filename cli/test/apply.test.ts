import { beforeEach, describe, expect, it, vi } from "vitest";
import { reduce } from "../core/reducer.js";
import { A, H, meta, World } from "./world.js";

/** `fix apply` with an invented chain: the holder ends one delegation, and the wallet only counts what it sends. */
const it_ = vi.hoisted(() => ({ histories: [] as (() => unknown)[], sent: 0 }));
vi.mock("../commands/disclosure.js", () => ({ history: async () => it_.histories.shift()!() }));
vi.mock("../lib/live.js", () => ({ addressOf: () => A("holder"), sleep: async () => {}, send: async () => (it_.sent++, { transactionHash: H("fix"), blockNumber: 1_050n, gasUsed: 1n }) }));
vi.mock("../core/ask.js", async (real) => ({
  ...(await real<object>()),
  lookNow: async (_r: unknown, _f: unknown, signer: string, chainId: number) => ({ chainId, signer, block: 1_049, active: true, changedInBlock: null, pending: 0 }),
  confirmEnded: async () => ({ by: "second", block: 1_051, ended: true, failed: [] }),
}));
const { apply } = await import("../commands/fix.js");
const m = meta(["T"]);
const before = () => new World().transfer("T", "payer", "holder", "a1").tx((w) => w.delegate("holder", "bookkeeper", "T", 3_000_000_000n));
const at = (w: World, block: number) => () => ({ source: { name: "RPC", rpc: { chainId: async () => 97 } }, state: reduce(w.events, block), meta: m, block, timestamp: 2_000_000_000 });
const id = async () => {
  const { fixPlan } = await import("../core/fix.js");
  const { exposure } = await import("../core/exposure.js");
  return fixPlan(exposure(reduce(before().events, 1_040), A("holder"), 2_000_000_000, m)).findings.find((f) => f.call)!.id;
};
beforeEach(() => void ((it_.sent = 0), (it_.histories = [])));

describe("`fix apply` after the transaction was sent", () => {
  it("control: ENDED, with the transaction in the report", async () => {
    it_.histories = [at(before(), 1_040), at(before().tx((w) => w.delegate("holder", "bookkeeper", "T", 0n)), 1_060)];
    expect(await apply(A("holder"), await id(), "HOLDER", [])).toMatchObject({ result: "ENDED", tx: H("fix") });
  });
  it("a provider that fails during the new reading does not hide that the fix was sent and confirmed", async () => {
    it_.histories = [at(before(), 1_040), () => { throw new Error("HTTP request failed. | status 429"); }];
    const r = await apply(A("holder"), await id(), "HOLDER", []).catch((e: Error) => ({ threw: e.message }));
    expect(it_.sent).toBe(1);
    expect(r).toMatchObject({ tx: H("fix") });
  });
});
