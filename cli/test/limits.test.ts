import { describe, expect, it } from "vitest";
import { LIMITS, warningsOf } from "../core/limits.js";
import { mostEvents } from "../core/site.js";

describe("the job warns well before the site is full (P6-A1)", () => {
  // 22 December 2026, and the simulated 31 January 2027 at the last day's growth and at double that (reports/p6-size.json)
  const today = { events: 224_000, lastDay: 59_000, siteMB: 17, seconds: 60, memoryMB: 1_500 };
  it("says nothing while there are more than two weeks left", () => {
    expect(warningsOf(today)).toEqual([]);
    expect(warningsOf({ ...today, lastDay: 0 })).toEqual([]);
  });
  it("does not take slow providers for growth: a real run took 338 s, 300 of them waiting (P7-A)", () => {
    const run = { events: 237_959, lastDay: 60_000, siteMB: 11, seconds: 338, memoryMB: 831 };
    expect(warningsOf(run)).toHaveLength(1);
    expect(warningsOf({ ...run, waited: 300 })).toEqual([]);
  });
  it.each(["siteMB", "seconds", "memoryMB"] as const)("names %s when it is full in less than two weeks, and when it is full", (k) => {
    const { most } = LIMITS[k];
    const at = (part: number) => warningsOf({ events: 1_000_000, lastDay: 50_000, siteMB: 1, seconds: 1, memoryMB: 1, [k]: most * part });
    expect(at(0.5)).toEqual([]); // 20 days
    expect(at(0.75)).toEqual([expect.stringMatching(/full in 6 days/)]);
    expect(at(1.2)).toEqual([expect.stringMatching(/That is too much/)]);
  });
  it("never lets all files together grow beyond the budget: the largest holders lose theirs first", () => {
    expect(mostEvents([10, 20, 30, 40_000])).toBe(15_000);
    expect(mostEvents([100, 200, 300, 400], 650)).toBe(399);
    expect(mostEvents([100, 200, 300, 400], 1_000)).toBe(15_000);
    expect(mostEvents([5, 5, 5], 11)).toBe(4);
  });
});
