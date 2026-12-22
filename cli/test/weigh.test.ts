import { describe, expect, it } from "vitest";
import { weigh } from "../core/weigh.js";

describe("what a total would tell because of its amounts (P6-C1)", () => {
  it("refuses a total that is one payment, however many empty ones are beside it", () => {
    expect(weigh([1_234_567n, 0n]).refuse).toMatch(/Only 1 of these 2 payments is above 0/);
    expect(weigh([0n, 0n, 7n, 0n]).refuse).toMatch(/the total would be that payment/);
    expect(weigh([0n, 0n]).refuse).toMatch(/Every one of these 2 payments is 0/);
  });
  it("warns when one payment is nearly the whole total, or when all are equal", () => {
    expect(weigh([1_000_000n, 1n])).toEqual({ refuse: null, warn: expect.stringMatching(/more than 95%/) });
    expect(weigh([95n, 5n])).toEqual({ refuse: null, warn: null });
    expect(weigh([96n, 4n]).warn).toMatch(/95%/);
    expect(weigh([5n, 5n, 5n]).warn).toMatch(/divided by 3/);
    expect(weigh([5n, 5n, 0n])).toEqual({ refuse: null, warn: null }); // the auditor does not know which one is empty
  });
  it("never names an amount", () => {
    for (const v of [[1_234_567n, 0n], [1_234_567n, 1n], [1_234_567n, 1_234_567n]]) expect(JSON.stringify(weigh(v))).not.toMatch(/1[,.]?234[,.]?567/);
  });
  it("two ordinary payments are fine", () => expect(weigh([60n, 40n])).toEqual({ refuse: null, warn: null }));
});
