import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

/** Every project file that a file imports at run time, and every package or Node module they name. Type imports vanish. */
function imports(entry: string, seen = new Map<string, string[]>()) {
  if (seen.has(entry)) return seen;
  const text = readFileSync(entry, "utf8");
  const names = [...text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"|^import\s+"([^"]+)"|\bimport\("([^"]+)"\)/gm)].map((m) => (m[1] ?? m[2] ?? m[3])!);
  seen.set(entry, names);
  for (const n of names) if (n.startsWith(".")) imports(join(dirname(entry), n.replace(/\.js$/, ".ts")), seen);
  return seen;
}

it.each(["cli/core/fix.ts", "cli/core/calls.ts", "cli/core/exposure.ts", "cli/core/reducer.ts", "cli/core/disclosure.ts", "cli/core/report.ts", "cli/core/slice.ts", "cli/core/fresh.ts", "cli/core/ask.ts", "cli/core/load.ts", "cli/core/overview.ts"])("%s can run in a browser: no Node import, no environment, no network, no key (C1)", (entry) => {
  const files = imports(entry);
  const outside = [...new Set([...files.values()].flat().filter((n) => !n.startsWith(".")))].sort();
  expect(outside.every((n) => n === "viem" || n === "viem/chains")).toBe(true);
  for (const f of files.keys()) expect(readFileSync(f, "utf8"), f).not.toMatch(/\bprocess\.|\bfetch\(|privateKeyToAccount|\bBuffer\b/);
});

it.each(["web/vite.app.config.ts", "web/vite.config.ts"])("%s builds in a folder whose name has a space (found in the clean clone, P6-E1)", (file) => {
  const text = readFileSync(file, "utf8");
  expect(text).toContain("fileURLToPath(new URL(");
  expect(text).not.toMatch(/import\.meta\.url\)\.pathname/); // it would give %20 instead of the space
});
