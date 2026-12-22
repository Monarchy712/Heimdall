import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matrixBits } from "../lib/chainview.js";
import { ACL_MATRIX_CODE, HAS_CODE } from "../lib/matrix-bytecode.js";

const ARTIFACT = "out/AclMatrix.sol/AclMatrix.json";

describe("batched access checks", () => {
  it("reads the bits in order, after the leading 0x01 byte", () => {
    const bit = matrixBits("0x018180", 9);
    expect(Array.from({ length: 9 }, (_, k) => bit(k))).toEqual([true, false, false, false, false, false, false, true, true]);
  });
  it("refuses an answer of the wrong size or without the marker", () => {
    expect(() => matrixBits("0x0181", 9)).toThrow(/unexpected matrix answer/);
    expect(() => matrixBits("0x008180", 9)).toThrow(/unexpected matrix answer/);
  });
  it.skipIf(!existsSync(ARTIFACT))("uses the code compiled from AclMatrix.sol", () => {
    expect(ACL_MATRIX_CODE).toBe(JSON.parse(readFileSync(ARTIFACT, "utf8")).bytecode.object);
  });
  it.skipIf(!existsSync(ARTIFACT.replaceAll("AclMatrix", "HasCode")))("uses the code compiled from HasCode.sol", () => {
    expect(HAS_CODE).toBe(JSON.parse(readFileSync(ARTIFACT.replaceAll("AclMatrix", "HasCode"), "utf8")).bytecode.object);
  });
});
