import { decodeFunctionData, keccak256, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import { TOKEN_ABI_V1 } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { NOBODY, practiceCall, refusePractice } from "../core/practice.js";

describe("practice mode (P5-F)", () => {
  it("gives access to the hash of a sentence, on the test token only, for one hour", () => {
    expect(NOBODY.toLowerCase()).toBe(`0x${keccak256(stringToHex("Heimdall practice: nobody has the key of this address")).slice(-40)}`);
    const c = practiceCall(1_800_000_000);
    expect([c.chainId, c.to]).toEqual([97, CHAIN.cUSDCMock]);
    expect(decodeFunctionData({ abi: TOKEN_ABI_V1, data: c.data })).toEqual({ functionName: "setOperator", args: [NOBODY, 1_800_003_600] });
    expect(c.text).toContain("for one hour");
  });
  it("does not start in a wallet that cannot pay the fee", async () => {
    const rpc = (wei: bigint) => ({ balance: async () => wei }) as never;
    expect(await refusePractice(rpc(0n), "0x01")).toMatch(/no test BNB/);
    expect(await refusePractice(rpc(1n), "0x01")).toBeNull();
  });
});
