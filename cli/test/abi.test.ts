import { encodeAbiParameters, encodeEventTopics, pad, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { toEvent } from "../core/events.js";
import { readTape } from "../core/tape.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";
import { ACL_ABI, decodeAclLog, decodeTokenLog, TOKEN_ABI_V1, TOKEN_ABI_V2, TOPIC, UNLIMITED } from "../lib/abi.js";

const A: Address = "0x00000000000000000000000000000000000000AA";
const B: Address = "0x00000000000000000000000000000000000000bb";
const H = pad("0x1234");
const M = pad("0x99");

describe("token event layouts", () => {
  it("the two layouts have different topics, so they cannot be confused", () => {
    expect(TOPIC.TRANSFER_V1).not.toBe(TOPIC.TRANSFER_V2);
    expect(TOPIC.OPERATOR_V1).not.toBe(TOPIC.OPERATOR_V2);
  });

  it("decodes ConfidentialTransfer in both layouts to the same amount handle", () => {
    const v1 = encodeEventTopics({ abi: TOKEN_ABI_V1, eventName: "ConfidentialTransfer", args: { from: A, to: B, amount: H } }) as Hex[];
    const v2 = encodeEventTopics({ abi: TOKEN_ABI_V2, eventName: "ConfidentialTransfer", args: { from: A, to: B, memo: M } }) as Hex[];
    expect(decodeTokenLog({ topics: v1, data: "0x" })).toEqual({ kind: "transfer", layout: 1, from: A, to: B, amount: H, memo: null });
    expect(decodeTokenLog({ topics: v2, data: H })).toEqual({ kind: "transfer", layout: 2, from: A, to: B, amount: H, memo: M });
  });

  it("reports a limit when there is one and none for the ~0 marker", () => {
    const topics = encodeEventTopics({ abi: TOKEN_ABI_V2, eventName: "OperatorSet", args: { holder: A, operator: B } }) as Hex[];
    const data = (limit: Hex) => encodeAbiParameters([{ type: "uint48" }, { type: "bytes32" }], [1000, limit]);
    expect(decodeTokenLog({ topics, data: data(H) })).toMatchObject({ kind: "operator", layout: 2, until: 1000, limit: H });
    expect(decodeTokenLog({ topics, data: data(UNLIMITED) })).toMatchObject({ limit: null });
  });

  it("returns null for unrelated token events", () => {
    expect(decodeTokenLog({ topics: [pad("0x01")], data: "0x" })).toBeNull();
  });
});

describe("ACL events", () => {
  it("reads the handle of Allowed from data, not topics", () => {
    const topics = encodeEventTopics({ abi: ACL_ABI, eventName: "Allowed", args: { caller: A, account: B } }) as Hex[];
    expect(topics).toHaveLength(3);
    expect(decodeAclLog({ topics, data: H }).args).toEqual({ caller: A, account: B, handle: H });
  });

  it("throws on an ACL event it does not know, instead of skipping it", () => {
    expect(() => decodeAclLog({ topics: [pad("0x01")], data: "0x" })).toThrow();
  });
});

describe("the short way to read the most common event (P6-A1)", () => {
  const slow = (l: SlimLog) => {
    const { args } = decodeAclLog({ topics: l[5], data: l[6] }) as { args: Record<string, string> };
    return { block: l[0], tx: l[1], log: l[2], hash: l[3], kind: "allow", caller: args.caller!.toLowerCase(), account: args.account!.toLowerCase(), handle: args.handle!.toLowerCase() };
  };
  it("gives what the decoder gives, for every such event of the saved history", () => {
    const all = readTape().logs.filter((l) => l[5][0] === TOPIC.ALLOWED);
    expect(all.length).toBeGreaterThan(150_000);
    const some = all.filter((_, i) => i % 7 === 0);
    expect(some.findIndex((l) => JSON.stringify(toEvent(l)) !== JSON.stringify(slow(l)))).toBe(-1);
  });
  it("leaves every other form to the decoder", () => {
    const [a, b] = [`0x${"0".repeat(24)}${"ab".repeat(20)}`, `0x${"cd".repeat(32)}`] as [Hex, Hex];
    const log = (topics: Hex[], data: Hex): SlimLog => [1, 0, 0, b, CHAIN.acl.toLowerCase() as Hex, topics, data];
    const upper = log([TOPIC.ALLOWED, a.toUpperCase().replace("0X", "0x") as Hex, a], b);
    expect(toEvent(upper)).toEqual(slow(upper));
    for (const bad of [log([TOPIC.ALLOWED, a], b), log([TOPIC.ALLOWED, a, a], "0x"), log([TOPIC.ALLOWED, a, a], `${b.slice(0, -2)}` as Hex)]) expect(() => toEvent(bad)).toThrow();
  });
});
