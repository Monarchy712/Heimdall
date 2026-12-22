import { encodeAbiParameters, getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { exposure } from "../core/exposure.js";
import { fixPlan } from "../core/fix.js";
import type { View } from "../core/load.js";
import { reduce } from "../core/reducer.js";
import { resumeFix, sendFix, type FixStep, type Pending, type Tools } from "../core/send.js";
import type { Followed, Hex, Rpc } from "../lib/rpc.js";
import { A, FOREVER, meta, World } from "./world.js";

const TX: Hex = `0x${"ab".repeat(32)}`;
const holder = A("holder");
const state = reduce(new World().transfer("T", "payer", "holder", "a1").tx((x) => x.delegate("holder", "bob", "T", FOREVER)).events);
const map = exposure(state, holder, 1_800_000_000, meta(["T"]));
const plan = fixPlan(map);
const view = { phase: "current", map, plan, state, asOf: { block: 1_100, timestamp: 1_800_000_000 }, saved: { index: { builtFrom: ["builder"] } } } as unknown as View;
const finding = plan.findings.find((f) => f.call)!;

/** A chain and a wallet in memory. The clock moves only when the code sleeps. */
function setup(o: { chain?: number[]; accounts?: Hex[]; wallet?: () => Promise<Hex>; follow?: (second: number) => Followed; nonce?: (second: number) => number; endedAt?: number; confirm?: "silent" } = {}) {
  let clock = 1_000_000;
  const second = () => (clock - 1_000_000) / 1000;
  let sent = 0;
  const kept: (Pending | null)[] = [];
  const steps: FixStep[] = [];
  const list = <T>(xs: T[]) => () => (xs.length > 1 ? xs.shift()! : xs[0]!);
  const [chain, accounts] = [list(o.chain ?? [97]), list(o.accounts ?? [getAddress(holder)])];
  const over = () => sent > 0 && second() >= (o.endedAt ?? 0);
  const rpc = {
    blockNumber: async () => 2_000n,
    getBlockHeader: async () => ({ timestamp: 1_800_000_500n }),
    getLogs: async () => [],
    nonce: async () => o.nonce?.(second()) ?? 7,
    follow: async () => o.follow?.(second()) ?? { seen: true, receipt: second() >= 2 ? { ok: true, block: 1_990, from: holder, to: finding.call!.to, logs: [] } : null },
    call: async () => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[[true, encodeAbiParameters([{ type: "uint64" }], [over() ? 0n : FOREVER])]]] as never),
  } as unknown as Rpc;
  const silent = { ...rpc, blockNumber: async () => Promise.reject(new Error("rate limit")) } as Rpc;
  const t: Tools = {
    signer: { account: async () => accounts(), chainId: async () => chain(), send: async (tx) => (expect(tx).toEqual({ from: holder, to: finding.call!.to, data: finding.call!.data }), sent++, o.wallet ? await o.wallet() : TX) },
    read: [{ name: "a", rpc }],
    confirm: [{ name: "builder", rpc }, { name: "other", rpc: o.confirm === "silent" ? silent : rpc }],
    keep: (p) => kept.push(p),
    problem: (e) => ({ code: (e as { code?: number }).code ?? null, text: (e as { code?: number }).code === 4001 ? "You rejected the request in your wallet. Nothing was sent." : String((e as Error).message) }),
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
  };
  return { t, kept, steps, on: (s: FixStep) => steps.push(s), sent: () => sent };
}
const names = (s: FixStep[]) => s.map((x) => x.step);

describe("ending a permission from a wallet (P5-D1, D2)", () => {
  it("checks, asks, waits, and says ended only after an independent provider agrees", async () => {
    const x = setup();
    const r = await sendFix(view, finding, x.t, x.on);
    expect(names(x.steps)).toEqual(["checking", "asking the wallet", "waiting", "in a block", "confirming", "ended"]);
    expect(r).toMatchObject({ step: "ended", by: "other", tx: TX, block: 1_990, replaced: false, seconds: { block: 2 } });
    expect(x.kept[0]).toMatchObject({ holder, tx: TX, nonce: 7, finding: { id: finding.id } });
    expect(x.kept.at(-1)).toBeNull();
  });

  it.each([
    ["the wrong network", { chain: [56] }, "chain", /another network \(chain 56\)/],
    ["the wrong account", { accounts: [A("bob")] }, "account", /only 0x.* can do this/],
    ["no account", { accounts: [null as unknown as Hex] }, "account", /No wallet is connected/],
    ["an account that changes while the checks run", { accounts: [getAddress(holder), A("bob")] }, "account", /changed while we checked/],
    ["a network that changes while the checks run", { chain: [97, 1] }, "account", /changed while we checked/],
  ])("does not send with %s", async (_what, o, because, why) => {
    const x = setup(o);
    expect(await sendFix(view, finding, x.t, x.on)).toMatchObject({ step: "refused", because, why: expect.stringMatching(why) });
    expect(x.sent()).toBe(0);
    expect(x.kept).toEqual([]);
  });

  it("does not send while another transaction waits, when the permission is over, or when the page is not current", async () => {
    let asked = 0;
    const waiting = setup({ nonce: () => 7 + (asked++ % 2) });
    expect(await sendFix(view, finding, waiting.t, waiting.on)).toMatchObject({ step: "refused", why: expect.stringMatching(/still waiting/) });
    const stale = setup();
    expect(await sendFix({ ...view, phase: "stale" }, finding, stale.t, stale.on)).toMatchObject({ step: "refused", why: expect.stringMatching(/out of date/) });
    const permanent = { ...finding, call: null, group: "cannot be undone" as const };
    expect(await sendFix(view, permanent, stale.t, stale.on)).toMatchObject({ step: "refused", why: expect.stringMatching(/Nothing can be sent/) });
    expect(waiting.sent() + stale.sent()).toBe(0);
  });

  it("a rejected request sends nothing and keeps nothing", async () => {
    const x = setup({ wallet: () => Promise.reject(Object.assign(new Error("User denied"), { code: 4001 })) });
    expect(await sendFix(view, finding, x.t, x.on)).toEqual({ step: "rejected", why: "You rejected the request in your wallet. Nothing was sent." });
    expect(x.kept).toEqual([]);
  });

  it("says that it takes long, and still finishes", async () => {
    const x = setup({ follow: (s) => ({ seen: true, receipt: s > 45 ? { ok: true, block: 1_990, from: holder, to: null, logs: [] } : null }) });
    expect((await sendFix(view, finding, x.t, x.on)).step).toBe("ended");
    expect(x.steps.filter((s) => s.step === "waiting").map((s) => s.step === "waiting" && s.slow)).toEqual([false, true]);
  });

  it("a transaction that fails in its block changed nothing", async () => {
    const x = setup({ follow: () => ({ seen: true, receipt: { ok: false, block: 1_991, from: holder, to: null, logs: [] } }) });
    expect(await sendFix(view, finding, x.t, x.on)).toEqual({ step: "reverted", tx: TX, block: 1_991 });
    expect(x.kept.at(-1)).toBeNull();
  });

  it("a transaction that nobody has seen for two minutes was dropped", async () => {
    const x = setup({ follow: () => ({ seen: false, receipt: null }) });
    expect(await sendFix(view, finding, x.t, x.on)).toEqual({ step: "dropped", tx: TX });
    expect(x.kept.at(-1)).toBeNull();
  });

  it("cancelled in the wallet: another transaction took its place, and the permission is still there", async () => {
    const x = setup({ follow: () => ({ seen: false, receipt: null }), nonce: (s) => (s > 3 ? 8 : 7), endedAt: 1e9 });
    expect(await sendFix(view, finding, x.t, x.on)).toEqual({ step: "replaced", tx: TX });
  });
  it("sped up in the wallet: the first hash never gets into a block, but the chain says that it is over", async () => {
    const x = setup({ follow: () => ({ seen: false, receipt: null }), nonce: (s) => (s > 3 ? 8 : 7) });
    expect(await sendFix(view, finding, x.t, x.on)).toMatchObject({ step: "ended", by: "other", replaced: true });
  });

  it("NOT CONFIRMED if no independent provider answers, and never confirmed by the builder of the history", async () => {
    const x = setup({ confirm: "silent" });
    expect(await sendFix(view, finding, x.t, x.on)).toMatchObject({ step: "not confirmed", block: 1_990, why: "other: rate limit" });
  });
  it("says so if the chain still shows the permission", async () => {
    const x = setup({ endedAt: 1e9 });
    expect(await sendFix(view, finding, x.t, x.on)).toMatchObject({ step: "still there", by: "other" });
  });

  it("goes on after a reload with what was kept, without asking the wallet again", async () => {
    const before = setup();
    await sendFix(view, finding, before.t, before.on);
    const kept = JSON.parse(JSON.stringify(before.kept[0])) as Pending;
    const x = setup();
    const { signer: _s, ...t } = x.t;
    // the fix is in a block by now
    const done = { ...t, confirm: [{ name: "other", rpc: { ...t.read[0]!.rpc, call: async () => encodeAbiParameters([{ type: "tuple[]", components: [{ type: "bool" }, { type: "bytes" }] }], [[[true, encodeAbiParameters([{ type: "uint64" }], [0n])]]] as never) } as Rpc }] };
    expect(await resumeFix(kept, ["builder"], done, x.on)).toMatchObject({ step: "ended", tx: TX });
    expect(names(x.steps)).toEqual(["waiting", "in a block", "confirming", "ended"]);
    expect(x.sent()).toBe(0);
  });

  it("keeps public data only", async () => {
    const x = setup();
    await sendFix(view, finding, x.t, x.on);
    expect(Object.keys(x.kept[0]!).sort()).toEqual(["ask", "at", "call", "finding", "holder", "nonce", "tx"]);
  });
});
