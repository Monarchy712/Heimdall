/**
 * Every click of the video (docs/submission/DEMO.md), in its order, with real times: the built page, the real chain 97 and
 * Zama's real relayer. One window and one wallet with three accounts, like the person who records it.
 *   HEIMDALL_DATA=<data folder> npx tsx web/test/rehearse.ts RECORDING_n        evidence: reports/p7-rehearsal.json
 *   HEIMDALL_SITE=<address of the public site> npx tsx web/test/rehearse.ts …   the same on the real site
 * The wallet is a stand-in that answers at once. A person needs more time for each of its questions, so they are counted.
 * It ends the Bookkeeper's permission, so it works once for each treasury. Never on the one for the video.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readSeed } from "../../cli/commands/seed.js";
import { initWallets } from "../../cli/commands/wallets.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { loadDotEnv, redact } from "../../cli/lib/env.js";
import { writeJson } from "../../cli/lib/files.js";
import * as live from "../../cli/lib/live.js";
import { drive, installWallet, signTyped } from "./bench.js";
import { launch, serve, SITE } from "./browser.js";

const name = process.argv[2] ?? "";
if (!/^RECORDING_\d+$/.test(name) || name === "RECORDING_2" || name === "RECORDING_5") throw new Error("usage: rehearse.ts RECORDING_n, but not 2 (the video) or 5 (the MetaMask test)");
loadDotEnv();
await live.requireTestnet();
initWallets(".env", ["PAGE_AUDITOR_CHROME"]);
const people = { Bookkeeper: "SEED_BOOKKEEPER", Treasury: name, Auditor: "PAGE_AUDITOR_CHROME" } as const;
type Who = keyof typeof people;
const holder = live.addressOf(name);
live.refuseReserved(holder);
const payments = readSeed()[name]!.steps.payments as { tx: string; amount: string }[];

const DATA = resolve(process.env.HEIMDALL_DATA ?? join(SITE, "data"));
const REAL = process.env.HEIMDALL_SITE;
const site = REAL ? { url: REAL.endsWith("/") ? REAL : `${REAL}/`, close: () => {} } : await serve(SITE, (path, body) => (path.startsWith("data/") ? (existsSync(join(DATA, path.slice(5))) ? readFileSync(join(DATA, path.slice(5))) : null) : body));
const { browser, close } = await launch("chrome");
const page = await browser.newPage();
const PICTURES = "docs/submission/images";
mkdirSync(PICTURES, { recursive: true });
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1.5 });
await page.evaluateOnNewDocument("globalThis.__name = (f) => f"); // tsx names functions with this helper

let me: Who = "Bookkeeper";
let asked: string[] = [];
const txs: string[] = [];
await installWallet(page, async (method, p) => {
  const wallet = people[me];
  if (method === "eth_requestAccounts") return asked.push("connect"), [live.addressOf(wallet)];
  if (method === "eth_accounts") return [live.addressOf(wallet)];
  if (method === "eth_chainId") return "0x61";
  if (method === "eth_signTypedData_v4") return asked.push("signature"), signTyped(live.account(wallet) as never, p[1]);
  if (method === "eth_sendTransaction") {
    if (Number(p[0].chainId) !== CHAIN.id || p[0].from.toLowerCase() !== live.addressOf(wallet).toLowerCase() || BigInt(p[0].value ?? 0) !== 0n) throw new Error("this wallet only sends its own calls without value on chain 97");
    asked.push("transaction");
    const tx = await live.broadcast(wallet, p[0].to, p[0].data);
    txs.push(tx);
    return tx;
  }
  throw Object.assign(new Error(`no ${method}`), { code: 4200 });
});
const on = drive(page, site.url);
const rows: { do: string; account: Who; seconds: number; wallet: string[]; shows: string }[] = [];
/** One click, and how long until the page shows what the sentence in the video needs. */
const act = async (what: string, click: () => Promise<unknown>, shows: string | RegExp, ms = 90_000) => {
  asked = [];
  const s = Date.now();
  await click();
  await on.sees(shows, ms);
  const text = await on.text();
  const seen = typeof shows === "string" ? shows : shows.exec(text)![0];
  rows.push({ do: what, account: me, seconds: (Date.now() - s) / 1000, wallet: asked, shows: seen.replace(/\s+/g, " ").replace(/\d[\d,]*\.\d+/g, "(amount)").slice(0, 160) });
  console.log(redact(JSON.stringify(rows.at(-1))));
};
const change = async (to: Who) => {
  me = to;
  rows.push({ do: `change the wallet's account to ${to}`, account: to, seconds: 0, wallet: ["account change"], shows: "" });
  await page.evaluate((a) => (window as any).__emit("accountsChanged", [a]), live.addressOf(people[to]));
};
const row = (tx: string) => `li.payment:has(a[href*="${tx}"])`;
const rowButton = async (tx: string) => (await page.waitForSelector(`${row(tx)} button`, { timeout: 15_000 }))!.click();
const rowSays = (tx: string, what: RegExp, ms = 90_000) => page.waitForFunction((sel: string, r: string) => new RegExp(r).test((document.querySelector(sel) as HTMLElement | null)?.innerText ?? ""), { timeout: ms, polling: 100 }, row(tx), what.source);
/** For the post thread: no decrypted amount is in a picture, not even one of our own test wallets. */
const look = async (file: string, at?: string) => {
  await page.evaluate(() => document.querySelectorAll<HTMLElement>("li.payment:has([data-testid=amount])").forEach((e) => (e.style.display = "none")));
  if (at) await page.$eval(at, (e) => e.scrollIntoView({ block: "center" }));
  else await page.evaluate(() => scrollTo(0, 0));
  await live.sleep(300);
  await page.screenshot({ path: `${PICTURES}/${file}.png` });
  await page.evaluate(() => document.querySelectorAll<HTMLElement>("li.payment").forEach((e) => (e.style.display = "")));
};

let failed: string | null = null;
const began = Date.now();
try {
  const checked = /confirms (the 1 finding|all \d+ findings)/;
  await act("open the start page", () => on.go(""), "Open the demo");
  await act("Open the demo", () => on.click("Open the demo"), checked);
  await look("demo-overview");
  await on.click(new RegExp(`^Review and end: ${live.addressOf(people.Bookkeeper)} can `));
  await on.sees("This account can read your new payments");
  await look("permission");
  await act("open the treasury for the video: Payments", () => on.go(`#/a/${holder}/payments`), checked);
  await act("Connect wallet", () => on.click(/^Connect (Test Wallet|wallet)$/), "By the access list in this history");
  const [first, second, third] = [payments[2]!, payments[3]!, payments[4]!];
  await act("Read amount, on one payment", async () => (await rowButton(first.tx), rowSays(first.tx, /\d\.\d\d|\d,\d{3}|Refused|No answer|Nothing was read/)), "Read amount");
  if (!(await page.$(`${row(first.tx)} [data-testid=amount]`))) throw new Error(`no amount: ${await page.$eval(row(first.tx), (e) => (e as HTMLElement).innerText)}`);

  await change("Treasury");
  await act("Overview", () => on.click(/^Overview$/), /\d+ permissions? you can end now/);
  await act("Review and end, next to the Bookkeeper", () => on.click(new RegExp(`^Review and end: ${live.addressOf(people.Bookkeeper)} can `)), "End this permission");
  await act("End this permission", () => on.click("End this permission"), /Ended, confirmed by [^\n]+|Nothing was sent|NOT CONFIRMED|still there|dropped/, 120_000);
  if (!/^Ended/.test(rows.at(-1)!.shows)) throw new Error(rows.at(-1)!.shows);
  await act("wait: what is left", () => page.waitForSelector("[data-testid=still]", { timeout: 90_000 }), "Ended, confirmed by");
  await look("ended");

  await change("Bookkeeper");
  await act("Payments", () => on.click(/^Payments$/), "Read amount");
  await act("Read amount, on another payment", async () => (await rowButton(second.tx), rowSays(second.tx, /Refused by|No answer|Nothing was read|\d,\d{3}/)), /Refused by the SDK's check[^\n]*/);
  await act("Ask Zama's network anyway", async () => (await on.click("Ask Zama's network anyway"), rowSays(second.tx, /Refused by Zama's relayer|Not readable yet|No answer|Nothing was read/, 120_000)), /Refused by Zama's relayer[^\n]*/);
  await look("refused-by-relayer", row(second.tx));

  await change("Treasury");
  await act("Disclose a total", () => on.click(/^Disclose a total$/), "Show an auditor the total");
  await page.select("#token", CHAIN.cUSDCMock.toLowerCase());
  await page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100, timeout: 30_000 });
  await page.type("#auditor", live.addressOf(people.Auditor));
  await page.type("#label", "Q4 income");
  await act("Check this period", () => on.click("Check this period"), /the sum of \d+ payments received|too much away/, 60_000);
  await look("total-preview", ".preview");
  await act("Disclose this total", () => on.click("Disclose this total"), /The auditor can read the total now|Nothing was sent|We could not look at the amounts first|would show a payment|dropped/, 240_000);
  if (!/^The auditor/.test(rows.at(-1)!.shows)) throw new Error(rows.at(-1)!.shows);
  await change("Auditor");
  await act("See what the auditor sees", () => on.click("See what the auditor sees"), /(NOT )?(COMPLETE|CONFIRMED)[^\n]*/);
  await act("Read total", async () => (await on.click("Read total"), page.waitForSelector(".reader [data-testid=amount]", { timeout: 90_000 })), /COMPLETE|CONFIRMED/);
  await act("Read amount, on a single payment", async () => (await rowButton(third.tx), rowSays(third.tx, /Refused by|No answer|Nothing was read|\d,\d{3}/)), /Refused by the SDK's check[^\n]*/);
  await look("auditor-refused", row(third.tx));
  await act("About this data", () => on.click(/^About this data$/), "What was not checked here");
} catch (e) {
  failed = redact((e as Error).message).slice(0, 1_200);
}
const all = rows.flatMap((r) => r.wallet);
const count = (x: string) => all.filter((y) => y === x).length;
writeJson("reports/p7-rehearsal.json", { at: new Date(began).toISOString(), browser: await browser.version(), site: REAL ? "the public site" : "the built page on this computer", treasury: { name, address: holder, note: "seeded demo" }, wallet: "a stand-in that answers at once. MetaMask itself was not rehearsed", asks: { connect: count("connect"), signatures: count("signature"), transactions: count("transaction"), accountChanges: count("account change") }, secondsOfWaiting: Math.round(rows.reduce((a, r) => a + r.seconds, 0) * 10) / 10, rows, transactions: txs, failed });
await close();
site.close();
console.log(failed ? `FAILED: ${failed}` : `ok, ${((Date.now() - began) / 1000).toFixed(0)} s`);
process.exit(failed ? 2 : 0);
