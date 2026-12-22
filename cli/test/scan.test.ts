import { describe, expect, it } from "vitest";
import { scan } from "../commands/scan.js";
import { TAMPER_KINDS, tamper } from "../commands/tamper.js";
import { toEvent } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import { readTape } from "../core/tape.js";
import { compareLists } from "../core/verify.js";

const HOLDER = "0x45f1445c0e6359f1b3d9fcdb1175a03baf78ed7d";
const tape = readTape();

describe("scan on the saved tape", () => {
  it("gives the same report and hash every time, whatever the case of the address", () => {
    const a = scan(HOLDER, tape);
    expect(scan(`0x${HOLDER.slice(2).toUpperCase()}`, tape)).toEqual(a);
    expect(a.hashes.report).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a.asOf.tapeSha256).toBe(tape.manifest.sha256);
  });
  it("refuses something that is not an address", () => {
    expect(() => scan("0x1234", tape)).toThrow(/not an address/);
  });
});

describe("tamper option", () => {
  it.each(TAMPER_KINDS)("%s changes one event in the copy only, and the change is found", (kind) => {
    const before = tape.logs.length;
    const t = tamper(tape, HOLDER, kind);
    expect(tape.logs.length).toBe(before);
    expect(t.tape.logs).not.toEqual(tape.logs);
    const acl = compareLists(t.tape.logs, tape.logs, "x");
    const order = reduce(t.tape.logs.map(toEvent)).problems;
    expect(JSON.stringify([...acl, ...order])).toContain(t.event);
  });
  it("refuses an unknown kind and an address without events", () => {
    expect(() => tamper(tape, HOLDER, "melt")).toThrow(/--tamper must be one of/);
    expect(() => tamper(tape, `0x${"12".repeat(20)}`, "drop")).toThrow(/no allow event/);
  });
});
