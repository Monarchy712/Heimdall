/**
 * P5-B5: search every version of every file that git has ever stored, on every branch, plus commit messages. The repository
 * is public, so a secret that was removed later would still be readable.   npx tsx cli/spikes/history-secrets.ts [part] [parts]
 * The numbers that could be keys are split into parts, because deriving 250,000 addresses takes a minute.
 * It uses the values from .env, the addresses of our own wallets, and a pattern for URLs with a token. It never prints one.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { checkText, keyOf, numbersIn, secretsOf } from "../lib/build-check.js";
import { loadDotEnv } from "../lib/env.js";
import { readLabels } from "../lib/labels.js";

loadDotEnv();
const [part, parts] = [Number(process.argv[2] ?? 0), Number(process.argv[3] ?? 1)];
const dir = ".";
const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { maxBuffer: 1 << 30 }).toString("utf8");
/** Three made-up URLs: two in cli/test/audit-job.test.ts, one of them with a placeholder for its password, and one in cli/test/annotate.test.ts. Nothing else is excused. */
const INVENTED = ["https://bsc-testnet.example.io/v1/" + "a1b2c3d4e5f6a7b8c9d0", "https://user:" + "${token}@node.example.io", "https://bsc.other.io/v2/" + "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"];
const secrets = secretsOf(process.env);
const ours = new Set(Object.keys(readLabels()).map((a) => a.toLowerCase()));
// Every object in the store, reachable or not: a dropped commit can still be fetched from GitHub by its hash.
const objects = git("cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype) %(objectsize)").trim().split("\n").map((l) => l.split(" ") as [string, string, string]);
const names = new Map(git("rev-list", "--all", "--objects").trim().split("\n").map((l) => [l.slice(0, 40), l.slice(41)] as const));
const wanted = objects.filter(([, type]) => type === "blob" || type === "commit" || type === "tag");
const out = spawnSync("git", ["-C", dir, "cat-file", "--batch"], { input: wanted.map(([h]) => h).join("\n") + "\n", maxBuffer: 1 << 30 }).stdout;
let at = 0;
let bytes = 0;
const numbers = new Map<string, string>();
const leaks: { object: string; file: string; what: string }[] = [];
for (const [hash, type] of wanted) {
  const nl = out.indexOf(10, at);
  const size = Number(out.subarray(at, nl).toString().split(" ")[2]);
  const raw = out.subarray(nl + 1, nl + 1 + size);
  at = nl + 1 + size + 1;
  bytes += size;
  const zipped = raw[0] === 0x1f && raw[1] === 0x8b;
  const text = (zipped ? gunzipSync(raw) : raw).toString("latin1");
  // A link to a transaction in the block explorer is public. `numbersIn` below still tests its hash as a private key of ours.
  const read = INVENTED.reduce((t, url) => t.replaceAll(url, ""), text).replace(/https:\/\/testnet\.bscscan\.com\/tx\/0x[0-9a-f]{64}(?![0-9a-z])/gi, "");
  const file = names.get(hash) || `(${type})`;
  if (part === 0) for (const what of checkText(read, secrets, new Set())) leaks.push({ object: hash.slice(0, 10), file, what });
  for (const n of numbersIn(text.toLowerCase())) if (!numbers.has(n)) numbers.set(n, `${hash.slice(0, 10)} ${file}`);
}
const mine = [...numbers].filter((_, i) => i % parts === part);
for (const [n, where] of mine) {
  const address = keyOf(n, ours);
  if (address) leaks.push({ object: where.slice(0, 10), file: where.slice(11), what: `the private key of ${address}` });
}
const everEnv = git("log", "--all", "--diff-filter=A", "--name-only", "--format=").split("\n").filter((f) => /(^|\/)\.env($|\.)|\.pem$|\.key$|id_rsa|keystore/i.test(f) && !f.endsWith(".env.example"));
console.log(JSON.stringify({ objects: wanted.length, reachable: names.size, megabytes: Math.round(bytes / 1e6), commits: wanted.filter(([, t]) => t === "commit").length, secretsLookedFor: secrets.length, ourAddresses: ours.size, possibleKeys: numbers.size, checkedHere: mine.length, secretFilesEverAdded: everEnv, leaks }, null, 1));
process.exit(leaks.length || everEnv.length ? 2 : 0);
