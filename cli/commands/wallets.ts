import { appendFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { registerSecret, UsageError } from "../lib/env.js";
import type { Hex } from "../lib/rpc.js";

/** Throwaway chain-97 wallets. TREASURY is the only one the user funds; it pays gas for the rest. */
export const ROLES = ["TREASURY", "AUDITOR", "DELEGATE", "PAYER", "OUTSIDER"] as const;
export type Role = (typeof ROLES)[number];
const varOf = (r: string) => `HEIMDALL_TEST_KEY_${r}`;

/** Append any missing test keys to `path`. Existing lines are never changed. Returns addresses only. */
export function initWallets(path = ".env", names: readonly string[] = ROLES): { role: string; address: Address; created: boolean }[] {
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const out: { role: string; address: Address; created: boolean }[] = [];
  let add = "";
  for (const role of names) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(role)) throw new UsageError(`${role} is not a wallet name`);
    const m = text.match(new RegExp(`^[ \\t]*(?:export[ \\t]+)?${varOf(role)}[ \\t]*=[ \\t]*["']?(0x[0-9a-fA-F]{64})["']?[ \\t]*(?:#.*)?$`, "m"));
    if (!m && new RegExp(`^[ \\t]*(?:export[ \\t]+)?${varOf(role)}[ \\t]*=`, "m").test(text)) throw new UsageError(`${varOf(role)} in ${path} is not a 32-byte key`);
    const key = (m?.[1] ?? generatePrivateKey()) as Hex;
    registerSecret(key);
    process.env[varOf(role)] = key; // usable at once, without reading the file again
    if (!m) add += `${varOf(role)}=${key}\n`;
    out.push({ role, address: privateKeyToAccount(key).address, created: !m });
  }
  if (add) {
    appendFileSync(path, (text && !text.endsWith("\n") ? "\n" : "") + add, { mode: 0o600 });
    chmodSync(path, 0o600);
  }
  return out;
}
