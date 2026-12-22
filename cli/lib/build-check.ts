import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { privateKeyToAddress } from "viem/accounts";
import { gunzipSync } from "node:zlib";
import { isPublicRpc } from "./public-rpcs.js";
import type { Hex } from "./rpc.js";

/**
 * Search files that will be published for keys and private RPC URLs. Three independent ways:
 *   1. any secret value from the environment, whole or in part (a key without 0x, the host or the token of a URL);
 *   2. any 32-byte number that is the private key of an address we use, which works without an .env;
 *   3. any URL that looks like it carries an API token.
 * It reports the file and the kind of secret, never the secret.
 */
export interface Leak {
  file: string;
  what: string;
}
const strip = (s: string) => s.toLowerCase().replace(/^0x/, "");
const TOKEN_URL = /https?:\/\/[^\s"'`<>\\)]*?(?:\/|=)(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g;
// Zama's public key files carry their ID in the URL. The ID is public.
// A package file of the npm registry (package-lock.json) has a long name with digits, but only up to its version.
const PUBLIC_URL = /amazonaws\.com\/PUB-p\d+\/(PublicKey|CRS)\/|^https:\/\/registry\.npmjs\.org\/(@[\w.-]+\/)?[\w.-]+\/-\/[\w.-]+$/;

export function secretsOf(env: Record<string, string | undefined>): { name: string; parts: string[] }[] {
  const out = [];
  for (const [name, v] of Object.entries(env)) {
    if (!v || !/KEY|SECRET|MNEMONIC|RPC|TOKEN|_PK$|PRIVATE/i.test(name)) continue;
    if (isPublicRpc(v)) continue; // no key in it, and the web app may use it
    const parts = [strip(v)];
    if (/^https?:/i.test(v)) {
      const u = new URL(v);
      parts.push(...`${u.hostname}/${u.pathname}/${u.search}`.split(/[/?&=]/).filter((x) => x.length >= 12).map((x) => x.toLowerCase()));
    }
    out.push({ name, parts: parts.filter((p) => p.length >= 12) });
  }
  return out;
}

/** Every 32-byte number in a text: each one could be a private key. */
export const numbersIn = (lower: string) => new Set((lower.match(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g) ?? []));
/** The address that a number is the private key of, if it is one of ours. */
export function keyOf(number: string, ours: ReadonlySet<string>): string | null {
  try {
    const address = privateKeyToAddress(`0x${number}` as Hex).toLowerCase();
    return ours.has(address) ? address : null;
  } catch {
    return null; // not a possible key
  }
}

export function checkText(text: string, secrets: ReturnType<typeof secretsOf>, ours: ReadonlySet<string>): string[] {
  const t = text.toLowerCase();
  const found = secrets.filter((s) => s.parts.some((p) => t.includes(p))).map((s) => `the value of ${s.name}`);
  if (ours.size)
    for (const n of numbersIn(t)) {
      const address = keyOf(n, ours);
      if (address) found.push(`the private key of ${address}`);
    }
  if ([...text.matchAll(TOKEN_URL)].some((m) => !PUBLIC_URL.test(/^[^\s"'`<>\\)]*/.exec(text.slice(m.index, m.index + 2_000))![0]))) found.push("a URL with what looks like an API token");
  return [...new Set(found)];
}

export function checkBuild(dir: string, env: Record<string, string | undefined>, ourAddresses: string[]): { files: number; leaks: Leak[] } {
  const secrets = secretsOf(env);
  const ours = new Set(ourAddresses.map((a) => a.toLowerCase()));
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  if (!files.length) throw new Error(`${dir} is empty: nothing was checked`);
  const leaks = files.flatMap((f) => {
    const raw = readFileSync(f);
    const text = (f.endsWith(".gz") ? gunzipSync(raw) : raw).toString("latin1");
    return checkText(text, secrets, ours).map((what) => ({ file: relative(dir, f), what }));
  });
  return { files: files.length, leaks };
}
