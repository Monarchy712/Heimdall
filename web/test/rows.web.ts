import { mkdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answers, openBench, wallet, type Bench, type Visit } from "./bench.js";
import { SD } from "./chain.js";
import { A, AUDITOR, company, E, person, TREASURY } from "./world.js";

/**
 * Found by Samyaak with MetaMask on 23 Dec 2026: while an amount was being asked for, "Received from 0x4B1c…CE37" stood in
 * a column of single letters. The last column of the row was as wide as its content, so a long sentence left nothing for
 * the middle one. Here every state of a row is measured, on both screens that have such rows.
 */
const WIDTHS = [320, 375, 540, 700, 720, 768, 900, 1024, 1160, 1280, 1520, 1920];
const PICTURES = process.env.HEIMDALL_ROWS;

describe("a payment's row keeps its shape in every state and at every width", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());

  /** What is wrong with the rows at this width: nothing, if every text has room. */
  const wrong = (v: Visit) =>
    v.page.evaluate(() => {
      const out: string[] = [];
      const lines = (e: Element) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
      };
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      document.querySelectorAll("li.payment").forEach((li, i) => {
        const side = li.querySelector(".side")!.getBoundingClientRect();
        if (side.width < 12 * rem) out.push(`row ${i}: only ${Math.round(side.width)} px for who paid`);
        li.querySelectorAll(".side .address a, .side .tag, .side .token a").forEach((e) => lines(e) > 1 && out.push(`row ${i}: "${e.textContent}" is broken into ${lines(e)} lines`));
        const row = li.getBoundingClientRect();
        li.querySelectorAll(".side *, .date *, .value, .value *, .working, .notice, .notice *, button").forEach((e) => {
          const r = e.getBoundingClientRect();
          if (r.width && (r.right > row.right + 1 || r.left < row.left - 1)) out.push(`row ${i}: <${e.tagName.toLowerCase()} class="${e.className}"> sticks out of the row`);
        });
        const what = li.querySelector(".working, .value")!.getBoundingClientRect();
        const apart = what.left >= side.right || what.top >= side.bottom - 1;
        if (!apart) out.push(`row ${i}: the amount covers who paid`);
      });
      if (document.documentElement.scrollWidth > innerWidth) out.push(`the page is ${document.documentElement.scrollWidth} px wide`);
      return out;
    });
  const measure = async (v: Visit, state: string, page: string) => {
    const bad: string[] = [];
    for (const width of WIDTHS) {
      await v.page.setViewport({ width, height: 900 });
      for (const x of await wrong(v)) bad.push(`${page}, ${state}, ${width} px: ${x}`);
      if (PICTURES && [375, 768, 1160].includes(width)) {
        mkdirSync(PICTURES, { recursive: true });
        await (await v.page.$("li.payment"))!.screenshot({ path: `${PICTURES}/${page}-${state.replaceAll(/\W+/g, "-")}-${width}-${process.env.BROWSER ?? "chrome"}.png` as never });
      }
    }
    return bad;
  };
  const SCREENS = [
    ["payments", `#/a/${TREASURY}/payments`, "treasury"],
    ["total", `#/total/${SD}/1`, "auditor"],
  ] as const;
  const LONG = "ABCDEFGHIJKLMNOP"; // the longest name that Heimdall shows (cleanSymbol)
  const chainOf = (decimals: number | null = 6) => {
    const change = (_p: string, x: any) => x && JSON.parse(JSON.stringify(x), (k, v) => (k === "decimals" ? decimals : v && typeof v === "object" && v.symbol === "T" ? { ...v, symbol: LONG } : Array.isArray(v) && v.length === 3 && v[1] === "T" ? [v[0], LONG, decimals] : v));
    const chain = company({ change, later: (w) => w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
    chain.head = chain.world.block + 1;
    chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_010, label: "Q4 income", amounts: ["p1", "p2", "p4", "p5"].map(E) }));
    chain.head = chain.world.block + 2;
    chain.relayer = "refuses";
    return chain;
  };
  const press = (v: Visit) => v.page.$eval("li.payment .value button", (b) => (b as HTMLElement).click());

  it.each(SCREENS)("%s: not asked, asking, waiting long, rejected and refused", async (page, route, who) => {
    let reject: (e: Error) => void = () => {};
    let waiting: Promise<unknown> | undefined = new Promise((_, no) => (reject = no));
    waiting.catch(() => {});
    const v = await bench.open({ chain: chainOf(), route, wallet: wallet(person(who).address, { signer: person(who), answer: (m) => (m === "eth_signTypedData_v4" ? waiting : undefined) }) });
    const bad: string[] = [];
    const look = async (state: string) => void bad.push(...(await measure(v, state, page)));
    try {
      await v.page.waitForSelector("li.payment", { timeout: 15_000 });
      await v.sees(LONG);
      await look("no wallet");
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.page.waitForSelector("li.payment .value button");
      await look("not asked");
      await press(v);
      await v.sees("Asking for the amount…");
      await look("asking");
      await v.sees("Your wallet may be waiting for a signature", 15_000);
      await look("waiting long");
      waiting = undefined;
      reject(Object.assign(new Error("User rejected the request."), { code: 4001 }));
      await v.sees("You rejected the signature", 15_000);
      await look("rejected");
      await press(v);
      if (who === "auditor") {
        await v.sees("Refused by the SDK's check", 15_000);
        await look("refused by the SDK");
        await v.click("Ask Zama's network anyway");
      }
      await v.sees("Refused by Zama's relayer", 20_000);
      await look("refused by the relayer");
      expect(bad).toEqual([]);
    } finally {
      await v.close();
    }
  });

  it.each([
    ["a small amount", "6500000", 6, "6.50"],
    ["the largest amount", "18446744073709551615", 6, "18,446,744,073,709.551615"],
    ["the largest amount of a token without decimals", "18446744073709551615", null, "18,446,744,073,709,551,615 of the smallest unit"],
  ] as const)("payments: %s, read", async (state, value, decimals, text) => {
    const v = await bench.open({ chain: chainOf(decimals), route: SCREENS[0][1], wallet: wallet(TREASURY, { signer: person("treasury") }) });
    try {
      await answers(v, value);
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.page.waitForSelector("li.payment .value button");
      await press(v);
      await v.sees(text, 15_000);
      expect(await measure(v, state, "payments")).toEqual([]);
    } finally {
      await v.close();
    }
  });
});
