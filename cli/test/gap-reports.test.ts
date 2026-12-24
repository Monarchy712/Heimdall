import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scan } from "../commands/scan.js";
import { readTape } from "../core/tape.js";

/**
 * SPEC.md, criterion 3: whoever clones the repository gets the committed scan reports, byte for byte. Nothing in
 * `npm test` compared them with the code, so a change of any sentence, order or count on real data went unnoticed.
 */
const files = readdirSync("reports").filter((f) => /^scan-.*\.json$/.test(f));
const tape = readTape();
// The reports belong to one state of the history. After `tape update` they are old until somebody makes them again: no reason to stop the data job.
const block = (f: string) => (JSON.parse(readFileSync(`reports/${f}`, "utf8")) as { asOf: { block: number } }).asOf.block;
describe.runIf(files.every((f) => block(f) === tape.manifest.pinned.block))("the committed scan reports are what the code says today", () => {
  it("there are eight of them", () => expect(files).toHaveLength(8));
  it.each(files)("%s", (f) => {
    const saved = JSON.parse(readFileSync(`reports/${f}`, "utf8")) as ReturnType<typeof scan>;
    expect(JSON.parse(JSON.stringify(scan(saved.holder, tape)))).toEqual(saved);
  });
});
