/**
 * GATE 5: the page and the command line give the same report hash for the same address at the same block.
 *   npx tsx web/test/same.ts chrome|firefox        needs dist/site with data cut from the saved tape (npm run preview:web)
 * The page's hash comes from its own screen "About this data"; the other one from reports/scan-*.json.
 */
import { readdirSync, readFileSync } from "node:fs";
import type { ScanReport } from "../../cli/core/report.js";
import { drive } from "./bench.js";
import { launch, serve, type Kind } from "./browser.js";

const kind = process.argv[2] as Kind;
const site = await serve();
const { browser, close } = await launch(kind);
const rows: { address: string; block: number; events: number; same: boolean; hash: string; ms: number }[] = [];
for (const f of readdirSync("reports").filter((f) => /^scan-.*\.json$/.test(f))) {
  const r = JSON.parse(readFileSync(`reports/${f}`, "utf8")) as ScanReport & { holder: string; hashes: { report: string }; asOf: { block: number; events: number } };
  const page = await browser.newPage();
  const v = drive(page, site.url);
  const s = Date.now();
  await v.go(`#/a/${r.holder}/data`);
  await v.sees("Fingerprint of this address's report", 30_000);
  const text = await v.text();
  const shown = /Fingerprint of this address's report\s+(0x[0-9a-f]{64})/.exec(text)?.[1];
  const block = Number(/up to block ([\d,]+)/.exec(text)![1]!.replaceAll(",", ""));
  rows.push({ address: r.holder, block, events: r.asOf.events, same: shown === r.hashes.report && block === r.asOf.block, hash: r.hashes.report, ms: Date.now() - s });
  await page.close();
}
await close();
site.close();
for (const r of rows) console.log(kind, r.address.slice(0, 10), r.block, r.same ? "same" : "DIFFERENT", r.hash.slice(0, 18), `${r.ms} ms`);
console.log(`${kind}: ${rows.filter((r) => r.same).length} of ${rows.length} the same`);
process.exit(rows.length && rows.every((r) => r.same) ? 0 : 2);
