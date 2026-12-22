import { encodeAbiParameters, encodeEventTopics, pad, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { ACL_ABI, decodeAclLog, decodeTokenLog, TOKEN_ABI_V1, TOKEN_ABI_V2, TOPIC, UNLIMITED } from "../lib/abi.js";
import type { Hex } from "../lib/rpc.js";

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
