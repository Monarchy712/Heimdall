import { mkdirSync } from "node:fs";
import { afterAll, beforeAll, describe, it } from "vitest";
import { openBench, rejected, wallet, type Bench, type Visit } from "./bench.js";
import { SD } from "./chain.js";
import { A, AUDITOR, company, E, HELPER, person, TREASURY } from "./world.js";

/**
 * A picture of every screen in light, dark and phone width, for a person to look at: SHOTS=1 npm run test:web -- shots.
 * It checks by itself that nothing is wider than the screen, that no text is squeezed into a column of letters, that all
 * text has the contrast of WCAG AA (4.5 to 1, or 3 to 1 if large), and that every control has a name.
 */
const DIR = "reports/screens";
const SIZES = [["light", 1280, "light"], ["dark", 1280, "dark"], ["phone", 390, "light"], ["phone-dark", 390, "dark"]] as const;
describe.runIf(process.env.BROWSER === "chrome")("every screen", () => {
  let bench: Bench;
  beforeAll(async () => {
    mkdirSync(DIR, { recursive: true });
    bench = await openBench();
  });
  afterAll(() => bench.close());

  const as = (name: "treasury" | "helper" | "auditor", o = {}) => wallet(person(name).address, { signer: person(name), ...o });
  const more = () => company({ later: (w) => w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
  const withTotal = (amounts: string[]) => {
    const chain = more();
    chain.head = chain.world.block + 1;
    chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_010, label: "Q4 income", amounts: amounts.map(E) }));
    chain.head = chain.world.block + 2;
    return chain;
  };
  const connect = (v: Visit) => v.click(/^Connect (Test Wallet|wallet)$/);
  const finding = async (v: Visit) => {
    await v.sees(/confirms (the 1 finding|all \d+ findings)/);
    await v.click(/Review and end: 0x.*as your operator/);
    await connect(v);
    await v.sees("End this permission");
  };
  const screens: Record<string, { chain?: () => ReturnType<typeof company>; route: string; wallet?: () => ReturnType<typeof as>; speed?: number; go: (v: Visit) => Promise<void> }> = {
    start: { route: "", wallet: () => as("treasury"), go: (v) => v.sees("Connect Test Wallet") },
    overview: { route: `#/a/${TREASURY}`, go: (v) => v.sees(/confirms (the 1 finding|all \d+ findings)/) },
    "overview-nothing-left": { route: `#/a/${A("nobody")}`, go: async (v) => (await v.sees("Nothing for you to end"), v.sees("There was no finding to confirm.")) },
    "overview-stale": { chain: () => (((c) => (c.failures.set("publicnode", "down").set("thirdweb", "down").set("onfinality", "down"), c))(company())), route: `#/a/${TREASURY}`, go: (v) => v.sees("This is not up to date") },
    finding: { route: `#/a/${TREASURY}`, wallet: () => as("treasury"), go: finding },
    "fix-waiting": { chain: () => ((c) => ((c.fate = "stuck"), c))(company()), route: `#/a/${TREASURY}`, wallet: () => as("treasury"), go: async (v) => (await finding(v), await v.click("End this permission"), v.sees("We go on when you come back")) },
    "fix-ended": { route: `#/a/${TREASURY}`, wallet: () => as("treasury"), go: async (v) => (await finding(v), await v.click("End this permission"), v.sees("Ended, confirmed by")) },
    "fix-rejected": { route: `#/a/${TREASURY}`, wallet: () => as("treasury", { answer: (m: string) => (m === "eth_sendTransaction" ? rejected() : undefined) }), go: async (v) => (await finding(v), await v.click("End this permission"), v.sees("Nothing was sent")) },
    payments: { route: `#/a/${TREASURY}/payments`, wallet: () => as("treasury"), go: async (v) => (await v.sees(/confirms (the 1 finding|all \d+ findings)/), await connect(v), await v.sees("Your wallet is this treasury"), v.sees("2027-01-15")) },
    "payments-refused": { chain: () => company({ later: (w) => w.tx((x) => x.delegate(TREASURY, HELPER, "T", 0n)) }), route: `#/a/${TREASURY}/payments`, wallet: () => as("helper"), go: async (v) => (await v.sees(/confirms (the 1 finding|all \d+ findings)/), await connect(v), await v.sees("may read none"), await v.click("Read amount"), v.sees("Refused by the SDK's check", 15_000)) },
    disclose: { chain: more, route: `#/a/${TREASURY}/disclose`, wallet: () => as("treasury"), go: async (v) => (await v.sees(/confirms (the 1 finding|all \d+ findings)/), await connect(v), await fill(v, AUDITOR), v.sees("What the auditor gets")) },
    "disclose-refused": { chain: () => company({ later: (w) => w.tx((x) => x.delegate(TREASURY, HELPER, "T", 0n)).transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")).transfer("T", "shop", TREASURY, E("p6")) }), route: `#/a/${TREASURY}/disclose`, go: async (v) => (await v.sees(/confirms (the 1 finding|all \d+ findings)/), await fill(v, HELPER), v.sees("This total would give too much away")) },
    "disclose-done": { chain: more, route: `#/a/${TREASURY}/disclose`, wallet: () => as("treasury"), go: async (v) => (await v.sees(/confirms (the 1 finding|all \d+ findings)/), await connect(v), await fill(v, AUDITOR), await v.click("Disclose this total"), await v.click("Disclose without this check"), v.sees("The auditor can read the total now", 15_000)) },
    total: { chain: () => withTotal(["p1", "p2", "p4", "p5"]), route: `#/total/${SD}/1`, wallet: () => as("auditor"), go: async (v) => (await connect(v), v.sees("COMPLETE: the total holds all 4", 12_000)) },
    "total-missing": { chain: () => withTotal(["p1", "p2", "p5"]), route: `#/total/${SD}/1`, go: (v) => v.sees("NOT COMPLETE", 12_000) },
    "total-unknown-contract": { route: `#/total/${A("fake")}/1`, go: (v) => v.sees("Do not trust this link") },
    practice: { route: "#/practice", wallet: () => as("helper"), go: async (v) => (await connect(v), v.sees("Give the test permission")) },
    data: { route: `#/a/${TREASURY}/data`, go: (v) => v.sees("What stays encrypted") },
  };
  const fill = async (v: Visit, auditor: string) => {
    await v.page.type("#auditor", auditor);
    await v.page.type("#label", "Q4 income");
    await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
    await v.click("Check this period");
  };
  const wanted = process.env.SHOTS && process.env.SHOTS !== "1" ? process.env.SHOTS.split(",") : null;
  describe.each(Object.entries(screens).filter(([n]) => !wanted || wanted.includes(n)))("%s", (name, s) => {
    it.each(SIZES)("%s", async (size, width, scheme) => {
      const v = await bench.open({ chain: (s.chain ?? company)(), route: s.route, wallet: s.wallet?.() ?? null, width, scheme, speed: s.speed });
      try {
        await s.go(v);
        const wide = await v.page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).position !== "absolute" && !e.closest(".scroll")).map((e) => `${e.tagName}.${e.className}`).slice(0, 5));
        if (process.env.SHOTS) await v.page.screenshot({ path: `${DIR}/${name}-${size}.png`, fullPage: true });
        const squeezed = await v.page.evaluate(() => {
          const found: string[] = [];
          const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = texts.nextNode(); n; n = texts.nextNode()) {
            const words = n.nodeValue!.trim();
            const range = document.createRange();
            range.selectNodeContents(n);
            const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
            if (words.length >= 4 && lines > 1 && words.length / lines < 5) found.push(`${words.slice(0, 30)} (${lines} lines)`);
          }
          return found.slice(0, 5);
        });
        const pale = await v.page.evaluate(() => {
          const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
          const light = (c: number[]) => {
            const [r, g, b] = c.slice(0, 3).map((x) => ((x /= 255), x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
            return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
          };
          const behind = (e: Element | null): number[] => {
            for (; e; e = e.parentElement) {
              const c = rgb(getComputedStyle(e).backgroundColor);
              if (c.length === 3 || c[3]! > 0) return c;
            }
            return [255, 255, 255];
          };
          const found = new Set<string>();
          const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = texts.nextNode(); n; n = texts.nextNode()) {
            const e = n.parentElement!;
            const s = getComputedStyle(e);
            if (!n.nodeValue!.trim() || !e.getClientRects().length || (e as HTMLButtonElement).disabled) continue;
            const [a, b] = [light(rgb(s.color)), light(behind(e))].sort((x, y) => y - x);
            const ratio = (a! + 0.05) / (b! + 0.05);
            const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
            if (ratio < (large ? 3 : 4.5)) found.add(`${n.nodeValue!.trim().slice(0, 24)} ${ratio.toFixed(2)}`);
          }
          return [...found].slice(0, 5);
        });
        const nameless = await v.page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, summary, [role=region], nav")]
            .filter((e) => !(e.innerText.trim() || e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || (e as HTMLInputElement).labels?.length || e.textContent!.trim()))
            .map((e) => e.outerHTML.slice(0, 80)),
        );
        if (pale.length) throw new Error(`too little contrast: ${pale.join(", ")}`);
        if (nameless.length) throw new Error(`no name for a screen reader: ${nameless.join(", ")}`);
        if (squeezed.length) throw new Error(`squeezed text: ${squeezed.join(", ")}`);
        if (wide.length) throw new Error(`wider than the screen: ${wide.join(", ")}`);
      } finally {
        await v.close();
      }
    });
  });
});
