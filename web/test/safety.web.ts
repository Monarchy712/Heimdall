import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answers, openBench, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { SD } from "./chain.js";
import { A, AUDITOR, company, E, person, TREASURY } from "./world.js";

const checked = /confirms (the 1 finding|all \d+ findings)/;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const overview = `#/a/${TREASURY}`;
const busy = () => company({ later: (w) => void w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
const withTotal = () => {
  const chain = busy();
  chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_010, label: "Q4", amounts: ["p1", "p2", "p4", "p5"].map(E) }));
  chain.head = chain.world.block + 2;
  return chain;
};

describe("updates, storage, wallets, access", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());
  const visit = async (o: Options, f: (v: Visit) => Promise<void>) => {
    const v = await bench.open(o);
    try {
      await f(v);
    } finally {
      await v.close();
    }
  };
  const as = (name: string) => wallet(person(name).address, { signer: person(name) });

  it("B14 after the site was updated, an open page says that it has to be reloaded", async () => {
    let gone = true;
    const chain = company();
    chain.relayer = "refuses";
    // a new version of the site has other file names, and GitHub Pages no longer has the old ones
    const onRequest: Options["onRequest"] = async (r) => (gone && /\/assets\/(web|configs|base-signer|fhevm-relayer)-.+\.js$/.test(r.url()) ? (await r.respond({ status: 404, body: "not found" }), true) : false);
    await visit({ chain, route: `${overview}/payments`, wallet: as("treasury"), onRequest }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("Your wallet is this treasury");
      await v.click("Read amount");
      await v.sees("Nothing was read", 15_000);
      const t = await v.text();
      expect(t, /The error says: .*/.exec(t)?.[0]).toMatch(/reload/i);
    });
  });

  it("B22 a total cannot be sent from a preview while the newest events are missing", async () => {
    const chain = busy();
    await visit({ chain, route: `${overview}/disclose`, wallet: as("treasury") }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees(checked);
      await v.page.type("#auditor", AUDITOR);
      await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
      await v.click("Check this period");
      await v.sees("Disclose this total");
      chain.failures.set("publicnode", "down").set("thirdweb", "down").set("onfinality", "down");
      await v.click("Check again");
      await v.sees("fixes are switched off", 20_000);
      expect(await v.page.$$eval("button:not(:disabled)", (l) => l.map((b) => (b as HTMLElement).innerText))).not.toContain("Disclose this total");
    });
  });
  it("B22b a preview does not outlive a new reading of the chain that forbids it", async () => {
    const chain = busy();
    await visit({ chain, route: `${overview}/disclose`, wallet: as("treasury") }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees(checked);
      await v.page.type("#auditor", AUDITOR);
      await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
      await v.click("Check this period");
      await v.sees("Disclose this total");
      // somebody becomes the holder's delegate for the disclosure contract: it could read every payment (ADR-019)
      chain.world.block = chain.head;
      chain.world.tx((x) => x.delegate(TREASURY, "spy", SD, 2n ** 64n - 1n));
      chain.head = chain.world.block + 1;
      await v.click("Check again");
      await v.sees(/3 findings/, 12_000).catch(() => {});
      await v.sees(checked);
      await pause(500);
      expect(await v.text()).not.toContain("Disclose this total");
    });
  });

  it("B23 a changed entry about a total in the browser's storage does not fill in somebody else's auditor", async () => {
    await visit({ chain: busy(), route: `${overview}/disclose`, wallet: as("treasury") }, async (v) => {
      await v.sees(checked);
      const entry = { holder: TREASURY, tx: `0x${"ab".repeat(32)}`, nonce: 1_000_000, at: 0, call: { chainId: 97, to: SD, data: "0x", text: "" }, finding: null, ask: null, total: { auditor: A("thief"), token: A("T"), direction: "in", from: 1, to: 2, label: "Q4" } };
      await v.page.evaluate((x: string) => localStorage.setItem("heimdall.pending", x), JSON.stringify(entry));
      await v.page.reload();
      await v.sees(checked);
      await pause(800);
      expect((await v.text()).toLowerCase()).not.toContain(A("thief"));
      expect(await v.page.$eval("#auditor", (e) => (e as HTMLInputElement).value).catch(() => "")).not.toBe(A("thief"));
    });
  });
  it("B23b a broken entry in the browser's storage does no harm", async () => {
    const good = { holder: TREASURY, tx: `0x${"ab".repeat(32)}`, nonce: 1, at: 0, call: {}, finding: null, ask: null };
    for (const entry of [{ ...good, total: {} }, { ...good, total: true, call: { to: SD } }, { ...good, finding: { id: "x" }, ask: { type: "operator" } }, { ...good, finding: { id: "x" }, ask: "x" }, { ...good, ask: 1 }])
      await visit({ chain: busy(), route: `${overview}/disclose` }, async (v) => {
        await v.sees(checked);
        await v.page.evaluate((x: string) => localStorage.setItem("heimdall.pending", x), JSON.stringify(entry));
        await v.page.reload();
        await v.sees(checked);
        await pause(800);
        expect(v.problems, JSON.stringify(entry)).toEqual([]);
      });
  });

  it("B24 a wallet without removeListener does not change the account of another one", () =>
    visit({ chain: company(), route: overview, wallet: wallet(A("stranger")) }, async (v) => {
      await v.sees(checked);
      await v.page.evaluate(() => {
        const on: Record<string, (x: unknown) => void> = {};
        (window as any).__old = on;
        const provider = { request: async ({ method }: { method: string }) => (method === "eth_chainId" ? "0x61" : ["0x1111111111111111111111111111111111111111"]), on: (e: string, f: (x: unknown) => void) => void (on[e] = f) };
        dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "2", rdns: "old.wallet", name: "Old Wallet", icon: "" }, provider }) }));
      });
      await v.click(/Review and end: 0x.*as your operator/);
      await v.click("Connect Old Wallet");
      await v.sees("0x1111…1111");
      await v.click("Disconnect");
      await v.click("Connect Test Wallet");
      await v.sees("This is not the treasury's wallet");
      await v.page.evaluate((a: string) => (window as any).__old.accountsChanged([a]), TREASURY);
      await pause(300);
      expect(await v.text()).toContain("This is not the treasury's wallet");
    }));

  it("B26 an amount stays with the account that read it when the wallet is disconnected, and is in no other place", async () => {
    const chain = company();
    chain.relayer = "refuses";
    await visit({ chain, route: `${overview}/payments`, wallet: as("treasury") }, async (v) => {
      await answers(v, "6500000");
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("Your wallet is this treasury");
      await v.click("Read amount");
      await v.sees("6.50", 15_000);
      await v.click("Disconnect");
      expect(await v.text()).not.toContain("6.50");
      const all = await v.page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.title, history.state, [...document.querySelectorAll("*")].flatMap((e) => [...e.attributes].map((a) => a.value))]));
      expect(all).not.toMatch(/6500000|6\.50/);
    });
  });

  const SCREENS = [["start", ""], ["overview", overview], ["payments", `${overview}/payments`], ["disclose", `${overview}/disclose`], ["data", `${overview}/data`], ["practice", "#/practice"], ["total", `#/total/${SD}/1`], ["unknown total", `#/total/${A("fake")}/1`], ["finding", "finding"], ["error", "#/a/hello"]] as const;
  it("A1 no screen is wider than 320 px, and nothing is cut off", async () => {
    const bad: string[] = [];
    await visit({ chain: withTotal(), route: "", wallet: as("treasury"), width: 320 }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      for (const [name, to] of SCREENS) {
        if (to === "finding") {
          await v.go(overview);
          await v.sees(checked);
          await v.click(/^Review and end/);
          await v.sees("What helps");
          await v.click(/Copy the unsigned call/);
        } else await v.go(to);
        if (to.includes(TREASURY)) await v.sees(name === "data" ? "What stays encrypted" : checked);
        if (name === "total") await v.sees("COMPLETE", 12_000);
        await pause(300);
        const w = await v.page.evaluate(() => {
          const out = [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => !e.closest(".scroll, .hidden, .skip, svg") && e.getBoundingClientRect().right > innerWidth + 1).map((e) => `${e.tagName.toLowerCase()}.${e.className} to ${Math.round(e.getBoundingClientRect().right)} "${e.innerText.slice(0, 40)}"`);
          return { page: document.documentElement.scrollWidth, out: out.slice(0, 3) };
        });
        if (w.page > 320 || w.out.length) bad.push(`${name}: ${w.page} px ${w.out.join("; ")}`);
      }
    });
    expect(bad).toEqual([]);
  });

  it.each(["light", "dark"] as const)("A2 every text has a contrast of 4.5 to 1, %s", async (scheme) => {
    const bad = new Set<string>();
    const look = (v: Visit, name: string) =>
      v.page.evaluate((n: string) => {
        const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
        const lum = ([r, g, b]: number[]) => [r!, g!, b!].map((x) => ((x /= 255), x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i]!, 0);
        const back = (e: Element | null): number[] => {
          for (let x = e; x; x = x.parentElement) {
            const c = parse(getComputedStyle(x).backgroundColor);
            if (c.length === 3 || c[3] === 1) return c;
          }
          return [255, 255, 255];
        };
        const out: string[] = [];
        for (const e of document.querySelectorAll<HTMLElement>("body *")) {
          if (![...e.childNodes].some((t) => t.nodeType === 3 && t.textContent!.trim()) || e.closest(".hidden, :disabled, .skip")) continue;
          const [a, b] = [lum(parse(getComputedStyle(e).color)), lum(back(e))];
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) out.push(`${n}: ${e.tagName.toLowerCase()}.${e.className} ${ratio.toFixed(2)} "${e.innerText.slice(0, 30)}"`);
        }
        return out;
      }, name);
    await visit({ chain: withTotal(), route: "", wallet: as("treasury"), scheme }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      for (const [name, to] of SCREENS) {
        if (to === "finding") {
          await v.go(overview);
          await v.sees(checked);
          await v.click(/^Review and end/);
        } else await v.go(to);
        await pause(1_200);
        for (const x of await look(v, name)) bad.add(x);
      }
      v.chain.failures.set("publicnode", "down").set("thirdweb", "down").set("onfinality", "down");
      await v.go(overview);
      await v.sees("This is not up to date", 20_000);
      for (const x of await look(v, "stale")) bad.add(x);
    });
    expect([...bad]).toEqual([]);
  });

  it("A3 with the keyboard: after 'End this permission' the focus is still in the page, and Tab goes on from there", () =>
    visit({ chain: company(), route: overview, wallet: wallet(TREASURY) }, async (v) => {
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.click("Connect Test Wallet");
      await v.sees("End this permission");
      await v.page.$$eval("button", (l) => (l.find((b) => b.textContent === "End this permission") as HTMLElement).focus());
      await v.page.keyboard.press("Enter");
      await v.sees("Ended, confirmed by");
      await pause(500);
      const at = await v.page.evaluate(() => document.activeElement?.tagName);
      await v.page.keyboard.press("Tab");
      const next = await v.page.evaluate(() => (document.activeElement as HTMLElement)?.innerText || document.activeElement?.getAttribute("aria-label"));
      expect({ at, next }).toEqual({ at: "BODY", next: expect.not.stringContaining("Skip to the content") });
    }));

  it("A4 every control has a name, every field has a label, and no id is used twice", async () => {
    const bad: string[] = [];
    await visit({ chain: withTotal(), route: "", wallet: as("treasury") }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      for (const [name, to] of SCREENS) {
        if (to === "finding") {
          await v.go(overview);
          await v.sees(checked);
          await v.click(/^Review and end/);
        } else await v.go(to);
        await pause(1_000);
        bad.push(...(await v.page.evaluate((n: string) => {
          const out: string[] = [];
          for (const e of document.querySelectorAll<HTMLElement>("a, button, summary")) if (!(e.innerText.trim() || e.getAttribute("aria-label"))) out.push(`${n}: ${e.outerHTML.slice(0, 80)}`);
          for (const e of document.querySelectorAll<HTMLInputElement>("input, select")) if (!e.labels?.length) out.push(`${n}: no label ${e.outerHTML.slice(0, 80)}`);
          const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
          for (const i of ids) if (ids.indexOf(i) !== ids.lastIndexOf(i)) out.push(`${n}: id ${i} twice`);
          for (const e of document.querySelectorAll("ul > :not(li), ol > :not(li)")) out.push(`${n}: ${e.outerHTML.slice(0, 60)} in a list`);
          return out;
        }, name)));
      }
    });
    expect(bad).toEqual([]);
  });
});
