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
  if (/^0x[0-9a-f]{64}$/i.test(value)) secrets.add(value.slice(2));
  try {
    const u = new URL(value);
    // A provider that refuses a key names it alone, without the rest of the URL.
    for (const part of [...u.pathname.split("/"), ...u.hostname.split(".")]) if (part.length >= 16 || (part.length >= 8 && /\d/.test(part) && /[a-z]/i.test(part))) secrets.add(part);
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
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "<redacted>");
  return out;
}

export { UsageError };

/** An RPC URL from the environment (RPC_BSC_TESTNET). Registered as a secret; never print it. */
export function rpcUrlFromEnv(name = "RPC_BSC_TESTNET"): string {
  if (name.includes(":")) throw new UsageError("give the name of a variable in .env, not the URL itself");
  const v = process.env[name];
  if (!v) throw new UsageError(`${name} is not set (put it in .env; see .env.example)`);
  registerSecret(v);
  return v;
}
