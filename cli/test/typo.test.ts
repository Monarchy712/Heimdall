import { encodeAbiParameters, encodeEventTopics, getAddress } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { UsageError } from "../lib/env.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { node, raw } from "./mocksite.js";
import { A, encode, H, meta, tapeOf, World } from "./world.js";

/** `disclosure create` with an invented chain and a wallet that only writes down what it is asked to send. */
const it_ = vi.hoisted(() => ({ tape: null as any, source: null as any, second: null as any, sent: [] as { to: string; data: string }[], read: (() => {}) as () => unknown }));
vi.mock("../core/tape.js", async (real) => ({ ...(await real<object>()), readTape: () => it_.tape }));
vi.mock("../commands/tape.js", () => ({ eventsSince: async (t: any) => ({ block: t.manifest.pinned.block, hash: t.manifest.pinned.hash, timestamp: t.manifest.pinned.timestamp, logs: [], meta: t.meta }) }));
vi.mock("../lib/sources.js", () => ({ sameProvider: (a: string, b: string) => a === b, checkSources: async (x: unknown) => x, healthy: () => it_.source, jobSources: () => [{ acl: [it_.second], builder: it_.second, tokens: it_.second }] }));
vi.mock("../lib/live.js", () => ({
  addressOf: () => A("holder"),
  allowed: async () => false,
  settled: async () => 0,
  readAll: async (_as: string, amounts: Hex[]) => (it_.read(), amounts).map((_, i) => BigInt(i + 5)),
  pub: () => ({ readContract: async () => [A("holder"), 3n, true, false, A("auditor"), A("T"), H("total")] }),
  send: async (_as: string, to: string, data: string) => (it_.sent.push({ to, data }), { transactionHash: H("tx"), gasUsed: 1n, blockNumber: 2_000n, logs: [closed(7n)] }),
}));
vi.mock("../commands/site.js", async (real) => ({ ...(await real<object>()), savedDisclosures: () => ({ block: 1_000, logs: [] }) }));
const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
const topics = (eventName: "Opened" | "Added" | "Closed", id: bigint) => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id, holder: A("holder"), auditor: A("auditor") } } as never) as Hex[];
const closed = (id: bigint) => ({ address: CHAIN.disclosureContracts[1], topics: topics("Closed", id), data: t(["bytes32", "uint256"], [H("total"), 3n]) });
const { create } = await import("../commands/disclosure.js");
const options = { as: "HOLDER", auditor: A("auditor"), token: A("T"), direction: "in" as const, from: 1_001, to: 1_003, label: "Q4" };

function chain(w: World, more: SlimLog[] = [], truth = w) {
  const wrap = (name: string, x: World) => {
    const n = node(name, x, 1_100);
    const getLogs = n.rpc.getLogs;
    n.rpc.getLogs = async (f, a, b) => [...(await getLogs(f, a, b)), ...more.filter((l) => [f.address].flat().some((y) => y?.toLowerCase() === l[4]) && [f.topics[0]].flat().includes(l[5][0]!) && (!f.topics[1] || f.topics[1] === l[5][1])).map(raw)];
    return { ...n, window: 1_000_000_000n, concurrency: 2, openLogs: true, cache: "" };
  };
  it_.tape = tapeOf(w.events.map(encode), 1_100, meta(["T"]));
  it_.source = wrap("RPC", w);
  it_.second = wrap("second", truth);
}
const three = () => new World().transfer("T", "payer", "holder", "p1").transfer("T", "payer", "holder", "p2").transfer("T", "payer", "holder", "p3");
beforeEach(() => void (it_.sent.length = 0));

/** An address with its checksum, and the same with one wrong character: a copy that went wrong. */
const RIGHT = getAddress("0xb00c0f7a9ceef24c0bace8f1c13b472dab59ace9");
const WRONG = `${RIGHT.slice(0, -1)}8`;

describe("a mistyped address on the command line", () => {
  it("control: the right address is disclosed to", async () => {
    chain(three());
    await create({ ...options, auditor: RIGHT }, []);
    expect(it_.sent).toHaveLength(2);
  });
  it("`disclosure create --auditor` with a typing mistake sends nothing, not even the permanent grant", async () => {
    chain(three());
    const e = await create({ ...options, auditor: WRONG }, []).then(() => null, (x: Error) => x);
    expect({ sent: it_.sent.length, usage: e instanceof UsageError, says: e?.message.split("\n")[0] }).toMatchObject({ sent: 0, usage: true });
  });
  it("an address in capital letters, which the page accepts, does not stop halfway either", async () => {
    chain(three());
    await create({ ...options, auditor: `0x${RIGHT.slice(2).toUpperCase()}` }, []).catch(() => {});
    expect(it_.sent.length === 0 || it_.sent.length === 2, `${it_.sent.length} transaction(s) sent`).toBe(true);
  });
  it("`scan` and `fix plan` say that it is a typing mistake, as the page does (core/load.ts)", async () => {
    const { requireAddress } = await import("../commands/scan.js");
    expect(() => requireAddress(RIGHT)).not.toThrow();
    expect(() => requireAddress(WRONG)).toThrow(UsageError);
  });
  it("`--resume` with something that is no number is a usage error", async () => {
    chain(three());
    await expect(create({ ...options, resume: "abc" }, [])).rejects.toThrow(UsageError);
  });
});
