// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/canonical.ts
import { keccak256, stringToBytes, type Hex } from "viem";

/**
 * Canonical form of a report: object keys sorted, numbers and bigints as decimal strings, no whitespace. The
 * top-level `hashes` and every `createdAt`, `gitCommit` and `run` key (times, call counts) are excluded, so a fresh clone gets the same hash.
 */
export const EXCLUDED_KEYS = new Set(["createdAt", "gitCommit", "run"]);

export function canonicalize(v: unknown, top = true): unknown {
  if (Array.isArray(v)) return v.map((x) => canonicalize(x, false));
  if (typeof v === "number" || typeof v === "bigint") return v.toString();
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) {
      if (EXCLUDED_KEYS.has(k) || (top && k === "hashes")) continue;
      out[k] = canonicalize(o[k], false);
    }
    return out;
  }
  return v;
}

export function canonicalJson(v: unknown): string {
  return JSON.stringify(canonicalize(v));
}

export function canonicalHash(v: unknown): Hex {
  return keccak256(stringToBytes(canonicalJson(v)));
}
