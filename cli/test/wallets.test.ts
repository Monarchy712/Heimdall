import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initWallets, ROLES } from "../commands/wallets.js";

const file = (text: string) => {
  const p = join(mkdtempSync(join(tmpdir(), "heimdall-")), ".env");
  writeFileSync(p, text);
  return p;
};

describe("wallets init", () => {
  it("appends one key per role, keeps existing lines and returns no key", () => {
    const p = file("RPC_BSC_TESTNET=https://example.invalid/abc"); // no trailing newline
    const w = initWallets(p);
    const text = readFileSync(p, "utf8");
    expect(text.startsWith("RPC_BSC_TESTNET=https://example.invalid/abc\n")).toBe(true);
    expect(w.map((x) => x.role)).toEqual([...ROLES]);
    expect(new Set(w.map((x) => x.address)).size).toBe(ROLES.length);
    expect(JSON.stringify(w)).not.toMatch(/0x[0-9a-f]{64}/i);
    expect(statSync(p).mode & 0o777).toBe(0o600);
  });

  it("is idempotent: a second run creates nothing and gives the same addresses", () => {
    const p = file("");
    const a = initWallets(p);
    const before = readFileSync(p, "utf8");
    const b = initWallets(p);
    expect(b.every((x) => !x.created)).toBe(true);
    expect(b.map((x) => x.address)).toEqual(a.map((x) => x.address));
    expect(readFileSync(p, "utf8")).toBe(before);
  });
});
