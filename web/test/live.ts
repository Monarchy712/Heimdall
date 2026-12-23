/**
 * The complete live flow (P5-G4, GATE 5): the built page in a real browser, the real chain 97, Zama's real relayer.
 *   HEIMDALL_DATA=<data folder> npx tsx web/test/live.ts chrome|firefox RECORDING_n        evidence: reports/p6-live.json
 *   HEIMDALL_SITE=<address of the public site> npx tsx web/test/live.ts …                  the same on the real site
 * It ends a permission and makes a total, so each browser can do it once for each treasury.
 * Three people with three browser contexts: a delegate, the holder and an auditor. Nothing is intercepted, and the
 * content security policy is in effect. The page never sees a key: this script signs, as a wallet extension would.
 * It never prints an amount, only whether the page showed the right one.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Page } from "puppeteer-core";
import { encodeFunctionData, parseAbi, type Address } from "viem";
import { readSeed } from "../../cli/commands/seed.js";
import { initWallets } from "../../cli/commands/wallets.js";
import { readDisclosure } from "../../cli/core/disclosure.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { loadDotEnv, redact } from "../../cli/lib/env.js";
import { writeJson } from "../../cli/lib/files.js";
import * as live from "../../cli/lib/live.js";
import { slim } from "../../cli/lib/slim.js";
import { drive, installWallet, signTyped } from "./bench.js";
import { launch, serve, SITE, type Kind } from "./browser.js";

const [kind, name] = [process.argv[2] as Kind, process.argv[3] ?? ""];
if (!["chrome", "firefox"].includes(kind) || !/^RECORDING_\d+$/.test(name) || !/^(PAGE_AUDITOR_\w+)?$/.test(process.argv[4] ?? "")) throw new Error("usage: live.ts chrome|firefox RECORDING_n [PAGE_AUDITOR_name]");
loadDotEnv();
const ERC20 = parseAbi(["function mint(address to, uint256 amount)", "function approve(address spender, uint256 amount) returns (bool)", "function wrap(address to, uint256 amount) returns (bytes32)"]);
const DELEGATE = kind === "chrome" ? "SEED_BOOKKEEPER" : "SEED_ADVISER";
/** Another auditor for a treasury where this browser's one has a total already. */
const AUDITOR = process.argv[4] ?? `PAGE_AUDITOR_${kind.toUpperCase()}`;
initWallets(".env", [AUDITOR]);
await live.requireTestnet();
const holder = live.addressOf(name);
live.refuseReserved(holder);
const seeded = readSeed()[name]!;
const known = new Map((Object.values(seeded.steps) as unknown[]).flat().filter((p): p is { handle: string; amount: string; tx: string; block: number } => !!p && typeof p === "object" && "handle" in p && "amount" in p).map((p) => [p.handle.toLowerCase(), p]));
const main = seeded.steps.payments as { handle: string; amount: string; tx: string; block: number }[];

const DATA = resolve(process.env.HEIMDALL_DATA ?? join(SITE, "data"));
const REAL = process.env.HEIMDALL_SITE;
const EVIDENCE = "reports/p6-live.json";
const site = REAL ? { url: REAL.endsWith("/") ? REAL : `${REAL}/`, close: () => {} } : await serve(SITE, (path, body) => (path.startsWith("data/") ? (existsSync(join(DATA, path.slice(5))) ? readFileSync(join(DATA, path.slice(5))) : null) : body));
const { browser, close } = await launch(kind);
const SCREENS = "reports/screens";
mkdirSync(SCREENS, { recursive: true });

const out: Record<string, unknown> = { browser: await browser.version(), site: REAL ? "the public site" : "the built page on this computer", treasury: { name, address: holder, note: "seeded demo" }, at: new Date().toISOString(), steps: {} };
const steps = out.steps as Record<string, unknown>;
const t0 = Date.now();
/** `who` acts now, so that person's tab is in front: Firefox slows down the ones behind it. */
const step = async <T extends object>(what: string, who: { page: Page }, f: () => Promise<T>): Promise<T> => {
  await who.page.bringToFront();
  const s = Date.now();
  const r = await f();
  steps[what] = { seconds: (Date.now() - s) / 1000, ...r };
  console.log(redact(JSON.stringify({ [what]: steps[what] })));
  return r;
};
const say: string[] = [];
/** One person: their own browser context, their own wallet. */
async function person(wallet: string) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const txs: string[] = [];
  let signatures = 0;
  page.on("console", (m) => say.push(m.text()));
  page.on("pageerror", (e) => say.push(`error: ${(e as Error).message}`));
  await page.setViewport({ width: 1280, height: 900 });
  const me = live.addressOf(wallet);
  await page.evaluateOnNewDocument("globalThis.__name = (f) => f"); // tsx names functions with this helper, also those that run in the page
  await installWallet(page, async (method, p) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [me];
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_signTypedData_v4") return signatures++, signTyped(live.account(wallet) as never, p[1]);
    if (method === "eth_sendTransaction") {
      if (Number(p[0].chainId) !== CHAIN.id || p[0].from.toLowerCase() !== me.toLowerCase() || BigInt(p[0].value ?? 0) !== 0n) throw new Error("this wallet only sends its own calls without value on chain 97");
      const tx = await live.broadcast(wallet, p[0].to, p[0].data);
      txs.push(tx);
      return tx;
    }
    throw Object.assign(new Error(`no ${method}`), { code: 4200 });
  });
  const hand = drive(page, site.url);
  return { page, ...hand, txs, signatures: () => signatures, me };
}
type Person = Awaited<ReturnType<typeof person>>;
const headline = (page: Page) => page.$eval("h1", (h) => h.textContent!);
const picture = (p: Person, what: string) => p.page.screenshot({ path: `${SCREENS}/live-${what}-${kind}.png` });
/** Click the button in the row of this payment. */
const rowButton = async (p: Person, tx: string) => {
  const e = await p.page.waitForSelector(`li.payment:has(a[href*="${tx}"]) button`, { timeout: 15_000 });
  await e!.click();
};
const rowText = (p: Person, tx: string) => p.page.$eval(`li.payment:has(a[href*="${tx}"])`, (e) => (e as HTMLElement).innerText);
const until = async <T>(f: () => Promise<T | null | false>, ms: number, what: string): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await live.sleep(100)) {
    const r = await f().catch(() => null);
    if (r) return r;
  }
  throw new Error(`waited ${ms / 1000} s for: ${what}`);
};
/** The page's text for this amount, exactly as a person reads it: "7,250.00" is 7250. */
const equal = (shown: string, amount: bigint) => /^[\d,]+(\.\d+)?$/.test(shown.trim()) && BigInt(shown.replaceAll(",", "").split(".")[0]!) * 1_000_000n + BigInt((shown.trim().split(".")[1] ?? "").padEnd(6, "0")) === amount;
/** Is an amount anywhere in what the browser keeps, in the address, or in the console? */
async function kept(p: Person, amount: bigint) {
  const store = await p.page.evaluate(async () => {
    const all: string[] = [location.href, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
    const names: string[] = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, no) => {
        const r = indexedDB.open(name!);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      for (const s of db.objectStoreNames) {
        const st = db.transaction(s).objectStore(s);
        const [keys, values] = await Promise.all([st.getAllKeys(), st.getAll()].map((r) => new Promise<unknown[]>((ok) => (r.onsuccess = () => ok(r.result as unknown[])))));
        names.push(`${name}/${s}: ${keys!.length} entries`);
        all.push(JSON.stringify(values, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), JSON.stringify(keys));
      }
      db.close();
    }
    return { all: all.join("\n"), names };
  });
  const forms = [amount.toString(), (amount / 1_000_000n).toLocaleString("en-US"), `0x${amount.toString(16)}`];
  return { amountKept: forms.some((f) => store.all.includes(f)), amountInConsole: forms.some((f) => say.join("\n").includes(f)), kept: store.names };
}

/**
 * One payment and an empty one, after the access of the former accountant ended: the newest two payments. A total of
 * these two would be the one payment (P6-C1). Made once for each treasury.
 */
async function emptyPayment() {
  if (seeded.steps["one real and one empty payment"]) return;
  const { blockNumber } = await live.send("PAYER", CHAIN.USDCMock as Address, encodeFunctionData({ abi: ERC20, functionName: "mint", args: [live.addressOf("PAYER"), 500_000_000n] }));
  await live.send("PAYER", CHAIN.USDCMock as Address, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [CHAIN.cUSDCMock as Address, 500_000_000n] }));
  await live.send("PAYER", CHAIN.cUSDCMock as Address, encodeFunctionData({ abi: ERC20, functionName: "wrap", args: [live.addressOf("PAYER"), 500_000_000n] }));
  const paid = (await live.pay("PAYER", CHAIN.cUSDCMock as Address, holder, [500_000_000n, 0n])).map((p) => ({ handle: p.handle, amount: String(p.amount), tx: p.tx, block: p.block }));
  seeded.steps["one real and one empty payment"] = paid;
  seeded.changedAfter ??= { block: Number(blockNumber) - 1, why: `the live flow of the web page pays it and ends permissions (${EVIDENCE})` };
  writeJson("data/seed.json", { ...readSeed(), [name]: seeded });
  for (const p of paid) known.set(p.handle.toLowerCase(), p);
}

let failed: unknown = null;
try {
  await emptyPayment();
  await live.settled(async () => (await live.pub().getBlock({ blockTag: "finalized" })).number! > BigInt(Math.max(...[...known.values()].map((p) => p.block))), true);
  const delegate = await person(DELEGATE);
  const treasurer = await person(name);
  await step("the page checks the treasury", treasurer, async () => {
    await Promise.all([delegate.go(`#/a/${holder}/payments`), treasurer.go(`#/a/${holder}`)]);
    await treasurer.sees(/confirms (the 1 finding|all \d+ findings)/, 60_000);
    return { headline: await headline(treasurer.page) };
  });
  const [first, other] = [main[2]!, main[3]!];
  await step("the delegate reads one payment", delegate, async () => {
    await delegate.sees(/confirms (the 1 finding|all \d+ findings)/, 60_000);
    await delegate.click(/^Connect (Test Wallet|wallet)$/);
    await delegate.sees("By the access list in this history");
    await rowButton(delegate, first.tx);
    const shown = await until(async () => (/Refused|Nothing was read|No answer/.test(await rowText(delegate, first.tx)) ? { bad: await rowText(delegate, first.tx) } : delegate.page.$eval(`li.payment:has(a[href*="${first.tx}"]) [data-testid=amount]`, (e) => ({ good: e.textContent! }))), 120_000, "the amount");
    if (!("good" in shown)) throw new Error(`the delegate could not read: ${shown.bad}`);
    const right = equal(shown.good, BigInt(first.amount));
    if (!right) throw new Error(`the page shows another amount than the one that was paid, of this form: ${shown.good.replace(/\d/g, "9")}`);
    return { payment: first.tx, rightAmount: right, signatures: delegate.signatures(), ...(await kept(delegate, BigInt(first.amount))) };
  });
  const before = await headline(treasurer.page);
  await treasurer.page.evaluate(() => void ((window as any).__same = true));
  const who = live.addressOf(DELEGATE);
  await step("the holder ends the delegate's access", treasurer, async () => {
    await treasurer.click(new RegExp(`^Review and end: ${who} can `));
    await treasurer.click(/^Connect Test Wallet$/);
    const s = Date.now();
    await treasurer.click("End this permission");
    await treasurer.sees(/Ended, confirmed by|Nothing was sent|NOT CONFIRMED|still there|failed|dropped/, 120_000);
    const text = await treasurer.text();
    const confirmed = /Ended, confirmed by (.+)/.exec(text)?.[1];
    if (!confirmed) throw new Error(`the fix did not end: ${text.slice(0, 1_500)}`);
    await picture(treasurer, "ended");
    const clickToConfirmed = (Date.now() - s) / 1000;
    // What the account can still do is said only after every event up to that block was read again (P6-C3).
    await treasurer.page.waitForSelector("[data-testid=still]", { timeout: 60_000 });
    return { tx: treasurer.txs[0], account: who, clickToConfirmed, confirmedBy: confirmed, clickToWhatIsLeft: (Date.now() - s) / 1000, still: await treasurer.page.$eval("[data-testid=still]", (e) => e.textContent) };
  });
  await step("the delegate is refused on another payment", delegate, async () => {
    await rowButton(delegate, other.tx);
    const text = await until(async () => /Refused by[^\n]*/.exec(await rowText(delegate, other.tx))?.[0], 60_000, "a refusal");
    await picture(delegate, "refused");
    return { payment: other.tx, says: text, amountShown: (await delegate.page.$(`li.payment:has(a[href*="${other.tx}"]) [data-testid=amount]`)) !== null };
  });
  await step("and Zama's own network refuses it too (P6-B3)", delegate, async () => {
    const s = Date.now();
    await delegate.click("Ask Zama's network anyway");
    const text = await until(async () => /(Refused by Zama's relayer|Not readable yet|No answer|Nothing was read)[^\n]*\n+[^\n]*/.exec(await rowText(delegate, other.tx))?.[0], 120_000, "the relayer's answer");
    if (!text?.startsWith("Refused by Zama's relayer")) throw new Error(`the relayer did not refuse: ${text}`);
    await picture(delegate, "refused-by-relayer");
    return { payment: other.tx, says: text as string, seconds: (Date.now() - s) / 1000, signatures: delegate.signatures(), amountShown: (await delegate.page.$(`li.payment:has(a[href*="${other.tx}"]) [data-testid=amount]`)) !== null };
  });
  await step("the overview changes without a reload", treasurer, async () => {
    await treasurer.click("Back to the overview");
    const after = await until(async () => ((h) => /end now|left for you to end/.test(h) && h !== before && h)(await headline(treasurer.page)), 5_000, "another number of permissions");
    const number = (h: string) => Number(/^\d+/.exec(h)?.[0] ?? 0);
    if (number(after) !== number(before) - 1) throw new Error(`the overview went from "${before}" to "${after}"`);
    return { before, after, reloaded: !(await treasurer.page.evaluate(() => (window as any).__same)) };
  });

  const auditor = await person(AUDITOR);
  const form = async (address: string) => {
    await treasurer.page.$eval("#auditor", (e) => ((e as HTMLInputElement).value = ""));
    await treasurer.page.type("#auditor", address);
    await treasurer.click("Check this period");
    await until(async () => /This total would give too much away|What the auditor gets/.test(await treasurer.text()), 60_000, "an answer about the period");
  };
  await step("a total for somebody who could read the payments is refused", treasurer, async () => {
    await treasurer.click("Disclose a total");
    await treasurer.sees("Show an auditor the total");
    await treasurer.page.select("#token", CHAIN.cUSDCMock.toLowerCase());
    await until(() => treasurer.page.$eval("#from", (e) => (e as HTMLInputElement).value), 20_000, "the first day");
    await treasurer.page.type("#label", `Live ${kind}`);
    await form(live.addressOf("SEED_FORMER"));
    const text = await treasurer.page.$eval(".notice", (e) => (e as HTMLElement).innerText);
    if (!/too much away/.test(text)) throw new Error(`not refused: ${text}`);
    await picture(treasurer, "total-refused");
    return { says: text.split("\n").filter((l) => l.trim().length > 20) };
  });
  await step("a total of one real and one empty payment is refused, and nothing is sent", treasurer, async () => {
    await treasurer.click("Use the period since then");
    await treasurer.sees(/the sum of 2 payments received/, 60_000);
    const [n, signed] = [treasurer.txs.length, treasurer.signatures()];
    await treasurer.click("Disclose this total");
    await treasurer.sees(/This total would show a payment|We could not look at the amounts first|The auditor can read the total now|Part 1 of/, 180_000);
    const text = await treasurer.page.$$eval(".preview .notice", (l) => l.map((e) => (e as HTMLElement).innerText).join("\n"));
    if (!/This total would show a payment/.test(text)) throw new Error(`not refused: ${text}`);
    if (treasurer.txs.length !== n) throw new Error("something was sent");
    await picture(treasurer, "total-empty-payment");
    return { says: text.split("\n").filter((l) => l.trim().length > 20), signatures: treasurer.signatures() - signed, sent: 0 };
  });
  await step("a payment that the auditor can read already is left out", treasurer, async () => {
    await form(live.addressOf("SEED_AUDITOR"));
    return { says: /\d+ payments? in this period (?:is|are) left out, because the auditor[^\n]*/.exec(await treasurer.text())![0] };
  });
  const link = await step("the holder discloses a total", treasurer, async () => {
    await form(auditor.me);
    const offered = /too much away/.test(await treasurer.text());
    if (offered) await treasurer.click("Use the period since then");
    await treasurer.sees("What the auditor gets", 30_000);
    const n = treasurer.txs.length;
    const s = Date.now();
    await treasurer.click("Disclose this total");
    await treasurer.sees(/The auditor can read the total now|Nothing was sent|We could not look at the amounts first|would show a payment|failed|dropped/, 240_000);
    const seconds = (Date.now() - s) / 1000;
    const text = await treasurer.text();
    const url = /https?:\/\/\S+#\/total\/0x[0-9a-f]{40}\/\d+/i.exec(text)?.[0];
    if (!url) throw new Error(`no total: ${text.slice(0, 1_500)}`);
    return { txs: treasurer.txs.slice(n), clickToDone: seconds, periodSinceWasOffered: offered, link: url.slice(url.indexOf("#")) };
  });
  await step("the auditor opens the link, connects and reads the total", auditor, async () => {
    await auditor.go(link.link);
    await auditor.sees(/COMPLETE|NOT CONFIRMED|NOT CHECKED|There is no such total/, 90_000);
    const verdict = /(?:NOT )?(?:COMPLETE|CONFIRMED|CHECKED)[^\n]*/.exec(await auditor.text())?.[0];
    await auditor.click(/^Connect (Test Wallet|wallet)$/);
    const s = Date.now();
    await auditor.click("Read total");
    const shown = await until(async () => (/Refused|Nothing was read|No answer/.test(await auditor.text()) ? { bad: await auditor.text() } : auditor.page.$eval(".reader [data-testid=amount]", (e) => ({ good: e.textContent! }))), 120_000, "the total");
    if (!("good" in shown)) throw new Error(`the auditor could not read: ${shown.bad.slice(0, 900)}`);
    // The sum of the seeded payments that the contract says are in it.
    const r = await live.pub().getTransactionReceipt({ hash: link.txs.at(-1) as `0x${string}` });
    const d = readDisclosure(r.logs.map((l) => slim({ ...l, blockNumber: `0x${l.blockNumber.toString(16)}`, transactionIndex: `0x${l.transactionIndex.toString(16)}`, logIndex: `0x${l.logIndex.toString(16)}`, blockHash: l.blockHash } as never)), link.link.split("/")[2]! as never, BigInt(link.link.split("/")[3]!))!;
    const sum = d.amounts.reduce((a, h) => a + BigInt(known.get(h.toLowerCase())!.amount), 0n);
    const right = equal(shown.good, sum);
    if (!right) throw new Error("the page shows another total than the sum of these payments");
    await picture(auditor, "total-read");
    return { verdict, payments: d.amounts.length, rightTotal: right, clickToRead: (Date.now() - s) / 1000, ...(await kept(auditor, sum)) };
  });
  await step("the auditor is refused on a single payment", auditor, async () => {
    await rowButton(auditor, main[4]!.tx);
    const says = await until(async () => /Refused by[^\n]*/.exec(await rowText(auditor, main[4]!.tx))?.[0], 60_000, "a refusal");
    await picture(auditor, "payment-refused");
    return { payment: main[4]!.tx, says };
  });
  out.console = [...new Set(say)].map((x) => x.slice(0, 160)).slice(0, 12);
  out.secondsInAll = (Date.now() - t0) / 1000;
} catch (e) {
  failed = e;
  out.failed = redact((e as Error).message).slice(0, 1_500);
  out.console = say.slice(-8).map((x) => redact(x).slice(0, 200));
} finally {
  const all = existsSync(EVIDENCE) ? JSON.parse(readFileSync(EVIDENCE, "utf8")) : {};
  const key = `${kind}${REAL ? ", public site" : ""}`;
  const { [`${key} (failed)`]: _old, ...rest } = all;
  writeJson(EVIDENCE, { ...rest, [failed ? `${key} (failed)` : key]: out });
  await close();
  site.close();
}
console.log(failed ? `FAILED: ${String(out.failed)}\n${JSON.stringify(out.console)}` : `ok, ${out.secondsInAll} s`);
process.exit(failed ? 2 : 0);
