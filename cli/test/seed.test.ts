import { describe, expect, it } from "vitest";
import { scan } from "../commands/scan.js";
import { checkSeed, madeAt, plantedUntil, readSeed } from "../commands/seed.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { compare, type Planted } from "../core/seed.js";
import { readManifest } from "../core/tape.js";
import { readLabels, type Labels } from "../lib/labels.js";
import { A, encode, FOREVER, H, meta, tapeOf, World } from "./world.js";

const NEVER = 2 ** 48 - 1;
const m = meta(["T", "Limited", "App", "Drop"], ["T", "Limited", "Drop"]);
/** The same plan as cli/commands/seed.ts, offline. */
const world = () =>
  new World()
    .transfer("T", "payer", "holder", "a1")
    .transfer("T", "payer", "holder", "a2")
    .transfer("Limited", "payer", "holder", "b1")
    .tx((w) => w.operator("T", "holder", "bot", NEVER))
    .tx((w) => w.allow("Limited", "Limited", "cap").allow("Limited", "holder", "cap").allow("Limited", "limited", "cap").operator("Limited", "holder", "limited", 3_000_000_000, "cap"))
    .tx((w) => w.delegate("holder", "bookkeeper", "T", 3_000_000_000n).delegate("holder", "adviser", "*", FOREVER).delegate("holder", "former", "T", 3_000_000_000n))
    .tx((w) => w.delegate("holder", "former", "T", 0n))
    .tx((w) => w.delegate("T", "support", "*", FOREVER))
    .tx((w) => w.observer("T", "holder", "0", "watcher").allow("T", "watcher", "holder:a2"))
    .transfer("T", "payer", "holder", "a3", (w) => w.allow("T", "watcher", "holder:a3").allow("T", "watcher", "a3"))
    .tx((w) => w.observer("T", "holder", "watcher", "0"))
    .tx((w) => w.allow("holder", "auditor", "a1"))
    .tx((w) => w.allow("auditor", "colleague", "a1"))
    .tx((w) => w.open("holder", "a2"))
    .transfer("T", "holder", "supplier", "p1", (w) => w.allow("App", "App", "p1"))
    .transfer("T", "holder", "supplier", "p2", (w) => w.allow("Drop", "Drop", "p2"))
    .transfer("Drop", "0", "holder", "d1");
const p = (what: string, who: string, finding: string): Planted => ({ what, account: A(who), finding, tx: H("tx") });
const planted = [
  p("operator without expiry", "bot", "operator on T, no expiry"),
  p("operator with a limit", "limited", "operator on Limited, with a limit"),
  p("delegate for one contract", "bookkeeper", "delegate for T"),
  p("wildcard delegate", "adviser", "delegate for every contract"),
  p("token-level reader", "support", "token-level reader on T"),
  p("ex-observer", "watcher", "permanent access, past-observer"),
  p("direct grant", "auditor", "permanent access, you-allowed"),
  p("re-share", "colleague", "permanent access, re-share"),
  p("app", "App", "permanent access, self-grant"),
  p("airdrop attack", "Drop", "permanent access, self-grant"),
  p("public amount", "holder", "public, 1"),
];
const saved = readManifest()!.pinned.block;
/** A treasury that was made after the end of the saved history is not in it yet. */
const real = Object.entries(readSeed()).filter(([, t]) => madeAt(t) <= saved).map(([name]) => name);
const map = (w: World) => exposure(reduce(w.events), A("holder"), 2_000_000_000, m);

describe("seeded treasuries (P3-C)", () => {
  it("finds every planted exposure and nothing else", () => {
    const e = map(world());
    const r = compare(planted, e);
    expect(r.missing).toEqual([]);
    expect(r.unexplained).toEqual([]);
    expect(r.found).toHaveLength(11);
    expect(r.found.find((x) => x.what === "airdrop attack")!.says).toMatch(/another token you have used or received/);
    expect(e.notCounted.endedDelegations).toBe(1);
  });

  it("reports a planted exposure that is gone and an account that nobody planted", () => {
    expect(compare(planted, map(world().tx((w) => w.operator("T", "holder", "bot", 0)))).missing.map((x) => x.what)).toEqual(["operator without expiry"]);
    expect(compare(planted, map(world().tx((w) => w.allow("holder", "stranger", "a3")))).unexplained.map((x) => x.account)).toEqual([A("stranger")]);
  });

  it("names our own accounts in a scan and says that the treasury is seeded (ADR-007)", () => {
    const w = world();
    const tape = tapeOf(w.events.map(encode), w.block, m);
    const labels = { [A("holder")]: { name: "Demo", note: "seeded demo" }, [A("adviser")]: { name: "Former adviser", note: "seeded demo" }, [A("elsewhere")]: { name: "Not in this report", note: "seeded demo" } } as Labels;
    const r = scan(A("holder"), tape, undefined, labels);
    expect(r.summary.conclusion).toMatch(/^Seeded demo treasury\. /);
    expect(Object.keys(r.labels!).sort()).toEqual([A("holder"), A("adviser")].sort());
    expect(scan(A("supplier"), tape, undefined, {})).not.toHaveProperty("labels");
  });

  it("a treasury that is newer than the saved history gets a clear answer, and one that was used later is checked as it was made", () => {
    const t = readSeed().RECORDING_4!;
    const made = madeAt(t);
    expect(made).toBeGreaterThan(149_000_000);
    const later = structuredClone(t);
    later.steps.x = { block: saved + 1 };
    expect(() => checkSeed("recording_4", { RECORDING_4: later })).toThrow(/^RECORDING_4 was made up to block \d+, and the saved history ends at block \d+\. .*tape update$/);
    // Its permissions were ended live at a later block. Without a note about that, the plan is still found.
    const { changedAfter, ...plain } = t;
    expect(changedAfter!.block).toBeGreaterThanOrEqual(made);
    expect(checkSeed("RECORDING_4", { RECORDING_4: plain }).ok).toBe(true);
    // A reserved one must still be as it was made.
    expect(checkSeed("RECORDING_4", { RECORDING_4: { ...plain, reserved: "a test" } }).ok).toBe(false);
    expect(plantedUntil("SHOWCASE", readSeed().SHOWCASE!)).toBeNull();
  });
  it.each(real)("%s, on the real tape: every planted exposure is found, nothing else, and every account is labelled", (name) => {
    const r = checkSeed(name);
    expect(r.missing).toEqual([]);
    expect(r.unexplained).toEqual([]);
    expect(r.found).toHaveLength(11);
    const labels = readLabels();
    for (const x of r.found) expect(labels[x.account]?.note, x.what).toBe("seeded demo");
    expect(r.conclusion).toMatch(/^Seeded demo treasury\. 10 accounts need review/);
    expect(r.found.find((x) => x.what.startsWith("airdrop"))!.says).toMatch(/another token/);
    // Judging ends before April 2027: everything that was planted as active must still be active then.
    if (plantedUntil(name, readSeed()[name]!)) return;
    const report = scan(r.address);
    const ends = [...report.canMove, ...report.delegates, ...report.tokenLevelReaders.flatMap((t) => t.readers)].map((x) => x.until);
    expect(ends).toHaveLength(5);
    for (const u of ends) expect(u === "no expiry" || u >= "2027-04-01").toBe(true);
  });
});
