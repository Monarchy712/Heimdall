/**
 * How long the page needs until it shows an address, for a built page with the data of another folder (P6-A1). New events
 * are left out: a simulated chain has no provider.   npx tsx web/test/load-time.ts <data folder> <address>...
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PredefinedNetworkConditions } from "puppeteer-core";
import { launch, serve, SITE } from "./browser.js";

const [data, ...addresses] = process.argv.slice(2) as [string, ...string[]];
const site = await serve(SITE, (path, body) => (path.startsWith("data/") ? (existsSync(join(data, path.slice(5))) ? readFileSync(join(data, path.slice(5))) : null) : body));
const { browser, close } = await launch("chrome");
for (const network of [null, "Fast 4G", "Slow 4G"] as const)
  for (const a of addresses) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    let bytes = 0;
    page.on("response", (r) => void (/\/data\//.test(r.url()) && r.buffer().then((b) => (bytes += b.length), () => {})));
    if (network) await page.emulateNetworkConditions(PredefinedNetworkConditions[network]);
    const t0 = Date.now();
    await page.goto(`${site.url}#/a/${a}`, { timeout: 90_000 });
    await page.waitForFunction(() => /Reading what happened since|not up to date|not a treasury|Too many events/i.test(document.body.innerText), { timeout: 90_000, polling: 20 });
    const seconds = (Date.now() - t0) / 1000;
    const text = await page.evaluate(() => document.querySelector("h1")?.textContent ?? "");
    console.log(JSON.stringify({ network: network ?? "local", address: a.slice(0, 10), seconds: Math.round(seconds * 10) / 10, dataKB: Math.round(bytes / 1000), headline: text.slice(0, 60) }));
    await context.close();
  }
await close();
site.close();
