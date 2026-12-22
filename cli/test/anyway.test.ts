import { decodeFunctionResult, encodeFunctionData, pad, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { yesToTheCheck } from "../core/anyway.js";
import { ACL_ABI, TOKEN_ABI_V1 } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";

const A = pad("0xa1", { size: 20 });
const V = pad("0x1", { size: 32 });
const ask = (to: string, data: Hex) => yesToTheCheck("eth_call", [{ to, data }, "latest"]);

describe("asking the network anyway (P6-B3)", () => {
  it("says yes to the three questions of the SDK's check", () => {
    const allowed = ask(CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "persistAllowed", args: [V, A] }))!;
    expect(decodeFunctionResult({ abi: ACL_ABI, functionName: "persistAllowed", data: allowed })).toBe(true);
    const delegated = ask(CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "isHandleDelegatedForUserDecryption", args: [A, A, A, V] }))!;
    expect(decodeFunctionResult({ abi: ACL_ABI, functionName: "isHandleDelegatedForUserDecryption", data: delegated })).toBe(true);
    const until = ask(CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "getUserDecryptionDelegationExpirationDate", args: [A, A, A] }))!;
    expect(decodeFunctionResult({ abi: ACL_ABI, functionName: "getUserDecryptionDelegationExpirationDate", data: until })).toBe(2n ** 64n - 1n);
  });
  it("leaves every other question to the real chain", () => {
    const data = encodeFunctionData({ abi: ACL_ABI, functionName: "persistAllowed", args: [V, A] });
    expect(ask(A, data)).toBeNull(); // another contract
    expect(yesToTheCheck("eth_getCode", [CHAIN.acl])).toBeNull();
    expect(ask(CHAIN.acl, "0x12345678")).toBeNull();
    expect(ask(CHAIN.acl, "0x")).toBeNull();
    expect(ask(A, encodeFunctionData({ abi: TOKEN_ABI_V1, functionName: "isOperator", args: [A, A] }))).toBeNull();
  });
});
