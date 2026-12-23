import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHAIN } from "../../cli/lib/chains.js";
import { PUBLIC_RPCS } from "../../cli/lib/public-rpcs.js";
import { openBench, wallet, type Bench, type Visit } from "./bench.js";
import { A, company, TREASURY } from "./world.js";

// P5-G1 and G3: what a picture of a screen cannot show.
/** The five nodes that the page uses (web/app/site.ts). */
const NODES = [PUBLIC_RPCS.publicnode, PUBLIC_RPCS.thirdweb, PUBLIC_RPCS.onfinality, PUBLIC_RPCS.sentio, PUBLIC_RPCS.bnbchain].map((u) => new URL(u));
describe("quality", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());
  const with_ = async (route: string, f: (v: Visit) => Promise<void>, w = wallet(TREASURY)) => {
    const v = await bench.open({ chain: company(), route, wallet: w });
    try {
      await f(v);
      expect(v.problems).toEqual([]);
    } finally {
      await v.close();
    }
  };
  /** Press Tab until the element with this text has the focus. Every stop on the way must be visible. */
  const tabTo = async (v: Visit, name: RegExp) => {
    for (let i = 0; i < 40; i++) {
      await v.page.keyboard.press("Tab");
      const at = await v.page.evaluate(() => {
        const e = document.activeElement as HTMLElement;
        const s = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        return { text: (e.innerText || e.getAttribute("aria-label") || e.id || e.tagName).trim(), ring: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2, inside: r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 };
      });
      if (at.text === "BODY") continue;
      expect(at, "the focus must be visible").toMatchObject({ ring: true, inside: true });
      if (name.test(at.text)) return;
    }
    throw new Error(`Tab never reached ${String(name)}`);
  };

  /** On a new screen, a screen reader starts at its headline. */
  const onHeadline = (v: Visit, text: string) =>
    v.page.waitForFunction((x: string) => document.activeElement?.tagName === "H1" && document.activeElement.textContent!.includes(x), { polling: 50, timeout: 3_000 }, text).catch(async () => {
      throw new Error(`the focus is not on the headline "${text}" but on ${await v.page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))}`);
    });

  it("a permission can be found and ended with the keyboard alone, and the focus is always visible", () =>
    with_("", async (v) => {
      await tabTo(v, /^address$/);
      await v.page.keyboard.type(TREASURY);
      await v.page.keyboard.press("Enter");
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      await onHeadline(v, "2 permissions you can end now");
      await tabTo(v, /^Review and end/);
      await v.page.keyboard.press("Enter");
      await v.sees("This account can move your tokens");
      await onHeadline(v, "This account can move your tokens");
      await tabTo(v, /^Connect Test Wallet/);
      await v.page.keyboard.press("Enter");
      await v.sees("End this permission");
      await tabTo(v, /^End this permission/);
      await v.page.keyboard.press("Enter");
      await v.sees("Ended, confirmed by");
    }));

  it("every screen has a language, a title, one headline, a main part, and headings in order", () =>
    with_("", async (v) => {
      for (const route of ["", `#/a/${TREASURY}`, `#/a/${TREASURY}/payments`, `#/a/${TREASURY}/disclose`, `#/a/${TREASURY}/data`, "#/practice", `#/total/${A("fake")}/1`, "#/nowhere"]) {
        await v.go(route);
        if (route.includes(TREASURY)) await v.sees(route.endsWith("data") ? "What stays encrypted" : /confirms (the 1 finding|all \d+ findings)/);
        const p = await v.page.evaluate(() => ({ lang: document.documentElement.lang, title: document.title, main: document.querySelectorAll("main").length, levels: [...document.querySelectorAll("h1,h2,h3")].map((h) => Number(h.tagName[1])) }));
        expect(p, route).toMatchObject({ lang: "en", main: 1 });
        expect(p.title, route).toMatch(/Heimdall/);
        expect(p.levels.filter((l) => l === 1), route).toHaveLength(1);
        p.levels.forEach((l, i) => expect(l - (p.levels[i - 1] ?? 0), `${route}: heading ${i}`).toBeLessThanOrEqual(1));
      }
    }));

  it("state is written in words, not only in colour", () =>
    with_(`#/total/${A("fake")}/1`, async (v) => {
      await v.sees("Do not trust this link");
      v.chain.failures.set("publicnode", "down").set("thirdweb", "down").set("onfinality", "down");
      const words = async () => v.page.$$eval(".notice", (l) => l.map((e) => /^[^A-Za-z]*(Problem|Careful):/.test(e.textContent!)));
      expect(await words()).toEqual([true]);
      await v.go(`#/a/${TREASURY}`);
      await v.sees("This is not up to date");
      expect(await words()).toEqual([true]);
      v.problems.length = 0; // the browser reports the failed connections itself
    }));

  it("it talks to this site and to the listed blockchain nodes only, and asks no one before an address is given", () =>
    with_("", async (v) => {
      await new Promise((r) => setTimeout(r, 300));
      expect([...v.hosts]).toEqual([]);
      await v.go(`#/a/${TREASURY}`);
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      expect(v.hosts.size).toBeGreaterThan(0);
      for (const h of v.hosts) expect(NODES.map((n) => n.host)).toContain(h);
    }));

  it("the build has no outside script, style, font or picture, and the policy allows only the hosts it needs", () => {
    const html = readFileSync("dist/site/index.html", "utf8");
    expect([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!).filter((u) => /^(https?:)?\/\//.test(u))).toEqual([]);
    const policy: Record<string, string[]> = Object.fromEntries((/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? "").split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k!, v]));
    expect(policy["default-src"]).toEqual(["'none'"]);
    for (const [k, v] of Object.entries(policy)) if (k !== "connect-src") expect(v.filter((x) => /https?:|^\*$|unsafe-inline|^'unsafe-eval'/.test(x)), k).toEqual([]);
    // The nodes, Zama's relayer, and the store from which Zama's SDK loads its public keys.
    const needed = [...NODES.map((n) => n.origin), CHAIN.relayerUrl, "https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com"];
    expect((policy["connect-src"] ?? []).filter((x) => x.startsWith("http")).sort()).toEqual(needed.sort());
    const css = readdirSync("dist/site/assets").filter((f) => f.endsWith(".css")).map((f) => readFileSync(join("dist/site/assets", f), "utf8")).join("");
    expect(css).not.toMatch(/@import|@font-face|url\((?!"?data:)/);
  });
});
