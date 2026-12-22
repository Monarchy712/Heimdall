// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/env.ts
import { existsSync } from "node:fs";
import { UsageError } from "./errors.js";

const secrets = new Set<string>();

/** Load `.env` from the working directory if present (Node >= 22 built-in). */
export function loadDotEnv(path = ".env"): void {
  if (existsSync(path)) process.loadEnvFile(path);
}

/** Register a value that must never appear in output. Also registers URL parts that identify it. */
export function registerSecret(value: string): void {
  if (!value) return;
  secrets.add(value);
  try {
    const u = new URL(value);
    if (u.pathname.length > 8) secrets.add(u.pathname);
    for (const v of u.searchParams.values()) if (v.length >= 8) secrets.add(v);
    if (u.username) secrets.add(u.username);
    if (u.password) secrets.add(u.password);
    secrets.add(u.host);
  } catch {
    /* not a URL */
  }
}

/** Replace every registered secret in a string. */
export function redact(text: string): string {
  let out = text;
  // longest first, so a full URL is replaced before its parts
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(s).join("<redacted>");
  return out;
}

export { UsageError };

/** An RPC URL from the environment (RPC_BSC_TESTNET). Registered as a secret; never print it. */
export function rpcUrlFromEnv(name = "RPC_BSC_TESTNET"): string {
  const v = process.env[name];
  if (!v) throw new UsageError(`${name} is not set (put it in .env; see .env.example)`);
  registerSecret(v);
  return v;
}
