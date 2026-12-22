import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { appendSegment, readTape, TapeError } from "../core/tape.js";
import { CHAIN } from "../lib/chains.js";
import type { SlimLog } from "../lib/windows.js";

const start = Number(CHAIN.aclDeployBlock);
const log = (i: number): SlimLog => [start + i, 0, i, `0x${i.toString(16).padStart(64, "0")}`, CHAIN.acl.toLowerCase() as `0x${string}`, [], "0x"];
const pin = (n: number) => ({ block: start + n, hash: "0xabc" as const, timestamp: 1 });
const none = { contracts: [], tokens: {} };
const dir = () => mkdtempSync(join(tmpdir(), "heimdall-tape-"));

describe("tape", () => {
  it("remembers every provider that built a part of the tape, so none of them counts as independent", () => {
    const d = mkdtempSync(join(tmpdir(), "tape-"));
    const one = appendSegment(null, [log(1)], pin(5), none, "X", d);
    const two = appendSegment(one, [log(6)], pin(8), none, "Y", d);
    expect(two.manifest.builtFrom).toBe("X, Y");
    expect(appendSegment(two, [log(9)], pin(10), none, "X", d).manifest.builtFrom).toBe("X, Y");
  });

  it("has the same hash whether it was built at once or in updates", () => {
    const [a, b] = [dir(), dir()];
    const all = [1, 2, 5, 8, 9].map(log);
    appendSegment(null, all, pin(10), none, "X", a);
    appendSegment(appendSegment(null, all.slice(0, 3), pin(6), none, "X", b), all.slice(3), pin(10), none, "Y", b);
    const [x, y] = [readTape(a), readTape(b)];
    expect(y.manifest.segments).toHaveLength(2);
    expect(y.manifest.sha256).toBe(x.manifest.sha256);
    expect(y.logs).toEqual(x.logs);
  });

  it("refuses files that were changed after they were written", () => {
    const d = dir();
    const t = appendSegment(null, [1, 2, 3].map(log), pin(5), none, "X", d);
    const f = join(d, t.manifest.segments[0]!.file);
    const lines = gunzipSync(readFileSync(f)).toString().split("\n");
    writeFileSync(f, gzipSync(lines.slice(1).join("\n")));
    expect(() => readTape(d)).toThrow(TapeError);
  });

  it("refuses a tape with a missing segment", () => {
    const d = dir();
    appendSegment(null, [log(1)], pin(5), none, "X", d);
    const m = JSON.parse(readFileSync(join(d, "manifest.json"), "utf8"));
    m.segments = [];
    writeFileSync(join(d, "manifest.json"), JSON.stringify(m));
    expect(() => readTape(d)).toThrow(/ends at block/);
  });
});
