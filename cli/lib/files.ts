// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/files.ts
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { redact } from "./env.js";

/** Pretty JSON with bigints as decimal strings; always redacted. */
export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const text = JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n";
  writeFileSync(path, redact(text));
}

/** Write a cache file so that another process never reads half of it: write next to it, then rename. */
export function writeAtomic(path: string, data: Uint8Array): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}
