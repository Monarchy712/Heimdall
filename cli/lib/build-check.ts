import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { privateKeyToAddress } from "viem/accounts";
import { gunzipSync } from "node:zlib";
import { numbersOf, type Packed } from "../core/pack.js";
import { isPublicRpc } from "./public-rpcs.js";
import type { Hex } from "./rpc.js";

/**
 * Search files that will be published for keys and private RPC URLs. Three independent ways:
 *   1. any secret value from the environment, whole or in part (a key without 0x, the host or the token of a URL);
 *   2. any 32-byte number that is the private key of an address we use, which works without an .env;
 *   3. any URL that looks like it carries an API token: in its path, its query, its login or its host name.
 * It reports the file and the kind of secret, never the secret.
 */
export interface Leak {
  file: string;
  what: string;
}
const strip = (s: string) => s.toLowerCase().replace(/^0x/, "");
const REST = "[^\\s\"'`<>\\\\)]*?";
const MIXED = "(?=[A-Za-z0-9_-]*\\d)(?=[A-Za-z0-9_-]*[A-Za-z])";
/** A login, a long word without hyphens in the host name, or a long word after a slash or an equals sign. */
const TOKEN_URL = new RegExp(`(?:https?|wss?)://(?:[^\\s"'\`<>\\\\)/@]+:[^\\s"'\`<>\\\\)/@]+@|[A-Za-z0-9.-]*?(?<![A-Za-z0-9])${MIXED}[A-Za-z0-9]{20,}(?![A-Za-z0-9])|${REST}[/=]${MIXED}(?:[A-Za-z0-9]{20,}|[A-Za-z0-9_-]{24,})(?![A-Za-z0-9_-]))`, "g");
// Zama's public key files carry their ID in the URL. The ID is public.
// A package file of the npm registry (package-lock.json) has a long name with digits, but only up to its version.
/** An address in the link of an explorer is no token. 64 digits could be a key, so they still count. */
const ADDRESS = /(?<=[/=])0x[0-9a-f]{40}(?![0-9a-z])/gi;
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

export function checkText(text: string, secrets: ReturnType<typeof secretsOf>, ours: ReadonlySet<string>, tested: Set<string> = new Set()): string[] {
  const t = text.toLowerCase();
  const found = secrets.filter((s) => s.parts.some((p) => t.includes(p))).map((s) => `the value of ${s.name}`);
  if (ours.size)
    for (const n of numbersIn(t)) {
      if (tested.has(n)) continue;
      const address = keyOf(n, ours);
      if (address) found.push(`the private key of ${address}`);
      else tested.add(n);
    }
  const urls = [...text.matchAll(TOKEN_URL)].map((m) => /^[^\s"'`<>\\)]*/.exec(text.slice(m.index, m.index + 2_000))![0]);
  if (urls.some((u) => !PUBLIC_URL.test(u) && u.replace(ADDRESS, "0x").search(TOKEN_URL) >= 0)) found.push("a URL with what looks like an API token");
  return [...new Set(found)];
}

const HISTORY = /\/data\/tape\/events-[\d-]+\.packed\.json\.gz$/;
export function checkBuild(dir: string, env: Record<string, string | undefined>, ourAddresses: string[]): { files: number; leaks: Leak[]; licences: boolean } {
  const secrets = secretsOf(env);
  const ours = new Set(ourAddresses.map((a) => a.toLowerCase()));
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  if (!files.length) throw new Error(`${dir} is empty: nothing was checked`);
  const read = (f: string) => {
    const raw = readFileSync(f);
    const text = (f.endsWith(".gz") ? gunzipSync(raw) : raw).toString("latin1");
    // The published history writes its values in base 64 (core/pack.ts). Here they are needed as they were.
    if (!f.endsWith(".json.gz") || !(text.startsWith('{"v":1,') || text.includes('"events":{"v":1,'))) return text;
    const v = JSON.parse(text) as Packed | { events: Packed };
    return `${text}\n${numbersOf("events" in v ? v.events : v).join("\n")}`;
  };
  // Testing one number takes 0.2 ms, and by the end of January the site can hold three million different ones. Nearly all
  // of them are encrypted values and transaction hashes of the history, which the chain itself published: at least two
  // providers returned each of its events. So these are not tested. Any number that is not on the chain is.
  const tested = new Set<string>();
  for (const f of files) if (HISTORY.test(f)) for (const n of numbersIn(read(f))) tested.add(n);
  const leaks = files.flatMap((f) => checkText(read(f), secrets, ours, tested).map((what) => ({ file: relative(dir, f), what })));
  // A page made of other people's packages has to carry the texts of their licences (P6-C6).
  const texts = files.find((f) => relative(dir, f) === "licenses.md");
  const licences = !files.some((f) => relative(dir, f) === "index.html") || (!!texts && ["@zama-fhe/sdk", "@fhevm/sdk", "preact", "viem"].every((p) => readFileSync(texts, "utf8").includes(`## ${p} - `)));
  return { files: files.length, leaks, licences };
}
