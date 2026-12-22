/**
 * GATE 5: the page and the command line give the same report hash for the same address at the same block.
 *   npx tsx web/test/same.ts chrome|firefox        needs dist/site with data up to the reports' block: npm run heimdall -- site data --out dist/site --to <block>
 * The page's hash comes from its own screen "About this data"; the other one from reports/scan-*.json.
 *   npx tsx web/test/same.ts chrome|firefox <folder>        the auditor's page against "disclosure check <id> --out <folder>/<id>.json"
 */
import { readdirSync, readFileSync } from "node:fs";
import type { ScanReport } from "../../cli/core/report.js";
import { drive } from "./bench.js";
import { launch, serve, type Kind } from "./browser.js";

const kind = process.argv[2] as Kind;
const site = await serve();
const { browser, close } = await launch(kind);
const folder = process.argv[3];
if (folder) {
  const contract = (JSON.parse(readFileSync("data/deployments.json", "utf8")) as { ScopedDisclosure: { address: string } }).ScopedDisclosure.address;
  const says = { COMPLETE: /COMPLETE(, but [^\n]*)?: the total holds all/, "NOT CONFIRMED": "NOT CONFIRMED", "NOT COMPLETE": "NOT COMPLETE:", CANCELLED: "CANCELLED: there is no total", "NOT CLOSED": "NOT FINISHED: there is no total yet" };
  let same = 0;
  const files = readdirSync(folder).filter((f) => /^\d+\.json$/.test(f)).sort((x, y) => parseInt(x) - parseInt(y));
  for (const f of files) {
    const cli = JSON.parse(readFileSync(`${folder}/${f}`, "utf8")) as { result: keyof typeof says; payments: number };
    const page = await browser.newPage();
    const v = drive(page, site.url);
    const s = Date.now();
    await v.go(`#/total/${contract}/${parseInt(f)}`);
    const ok = await v.sees(says[cli.result], 40_000).then(() => true, () => false);
    const text = await v.text();
    const count = cli.result !== "COMPLETE" || new RegExp(`the total holds all ${cli.payments} payments`).test(text);
    if (ok && count) same++;
    console.log(kind, parseInt(f), cli.result, ok && count ? "same" : `DIFFERENT: ${text.slice(0, 400)}`, `${Date.now() - s} ms`);
    await page.close();
  }
  await close();
  site.close();
  console.log(`${kind}: ${same} of ${files.length} verdicts the same`);
  process.exit(files.length && same === files.length ? 0 : 2);
}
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
