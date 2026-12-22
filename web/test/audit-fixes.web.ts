import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openBench, wallet, type Bench, type Options, type Visit } from "./bench.js";
import type { MockChain } from "./chain.js";
import { SD } from "./chain.js";
import { A, AUDITOR, company, E, FOREVER, NEVER, person, TREASURY } from "./world.js";
import type { World } from "../../cli/test/world.js";

/** Something happens on the chain while the page is open. */
const meanwhile = (chain: MockChain, f: (w: World) => void) => {
  chain.world.block = chain.head;
  chain.world.tx(f);
  chain.head = chain.world.block + 1;
};
const checked = /confirms (the 1 finding|all \d+ findings)/;

describe("the audit of fixes, totals and wallets (P6-C3)", () => {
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
  const toOperator = async (v: Visit, connect = true) => {
    await v.sees(checked);
    await v.click(/Review and end: 0x.*as your operator/);
    if (connect) await v.click("Connect Test Wallet");
  };
  const overview = `#/a/${TREASURY}`;

  it("A: 'no other way' comes from a scan made after the fix, and not from the page's old one", async () => {
    const chain = company();
    await visit({ chain, route: overview, wallet: wallet(TREASURY) }, async (v) => {
      await toOperator(v);
      meanwhile(chain, (x) => x.delegate(TREASURY, "bot", "*", FOREVER)); // the same account gets a second way in
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await new Promise((r) => setTimeout(r, 2_500)); // time enough for a new scan
      const still = await v.page.$eval("[data-testid=still]", (e) => e.textContent!);
      expect(still).not.toContain("we found no other way");
      expect(still).toContain("decrypt everything you can read on every contract");
    });
  });

  it("B: a permission that was given again is not shown as ended, and can be ended again", async () => {
    const chain = company();
    await visit({ chain, route: overview, wallet: wallet(TREASURY) }, async (v) => {
      await toOperator(v);
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await v.click("Back to the overview");
      await v.sees("1 permission you can end now");
      meanwhile(chain, (x) => x.operator("T", TREASURY, "bot", NEVER)); // an app asked for it once more
      await v.sees("Check again");
      await v.click("Check again");
      await v.sees("2 permissions you can end now");
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.sees("This account can move your tokens");
      const t = await v.text();
      expect(t).not.toContain("Ended, confirmed by");
      expect(t).toContain("End this permission");
    });
  });

  it("C: a total that was sped up in the wallet is on the chain, so the page never says 'Nothing was disclosed'", async () => {
    const chain = company({ later: (w) => w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
    // The wallet sends the total again with a higher fee: the page knows the first hash, and the second one gets into a block.
    const speedUp = (m: string, p: any[]) => (m === "eth_sendTransaction" && p[0].to.toLowerCase() === SD ? (chain.send(p[0].from, p[0].to, p[0].data), `0x${"dead".repeat(16)}`) : undefined);
    await visit({ chain, route: `#/a/${TREASURY}/disclose`, speed: 4, wallet: wallet(person("treasury").address, { answer: speedUp }) }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees(checked);
      await v.page.type("#auditor", AUDITOR);
      await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
      await v.click("Check this period");
      await v.click("Disclose this total");
      await v.sees("We could not look at the amounts first", 40_000); // the relayer is down here
      await v.click("Disclose without this check");
      await v.sees(/Another transaction took its place|The auditor can read the total now/, 25_000);
      expect(chain.totals.length).toBe(3); // Opened, Added, Closed: the auditor has the total for good
      expect(await v.text()).not.toContain("Nothing was disclosed");
    });
  });

  it("D: after a reload, a provider that built the saved history does not confirm its own work", async () => {
    // What the data job writes when thirdweb is used up and Sentio collects (cli/lib/sources.ts, jobSources)
    const chain = company({ change: (path, v) => (path === "index.json" ? { ...v, builtFrom: ["thirdweb", "sentio"] } : v) });
    chain.fate = "stuck";
    let data: `0x${string}` = "0x";
    await visit({ chain, route: overview, wallet: wallet(TREASURY, { answer: (m, p) => void (m === "eth_sendTransaction" && (data = p[0].data)) }) }, async (v) => {
      await toOperator(v);
      await v.click("End this permission");
      await v.sees("We go on when you come back");
      chain.failures.set("bnbchain", "mute");
      await v.page.reload();
      await v.sees("Wait for a block");
      chain.mine(`0x${"f1".padStart(64, "0")}`, data);
      await v.sees(/Ended, confirmed by|NOT CONFIRMED/, 12_000);
      expect(await v.text()).not.toContain("Ended, confirmed by Sentio");
    });
  });

  it("E: two quick clicks ask the wallet once", async () => {
    const chain = company({ later: (w) => w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
    const asked: string[] = [];
    const slow = async (m: string, p: any[]) => {
      if (m !== "eth_sendTransaction") return undefined;
      asked.push(`${p[0].to} ${p[0].data.slice(0, 10)}`);
      return new Promise(() => {}); // the wallet's window is open
    };
    await visit({ chain, route: `#/a/${TREASURY}/disclose`, wallet: wallet(person("treasury").address, { answer: slow }) }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees(checked);
      await v.page.type("#auditor", AUDITOR);
      await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
      await v.click("Check this period");
      await v.sees("Disclose this total");
      const twice = (text: string) =>
        v.page.evaluate((t) => {
          const b = [...document.querySelectorAll("button")].find((x) => x.innerText === t)!;
          b.click();
          b.click();
        }, text);
      await twice("Disclose this total");
      await v.sees("We could not look at the amounts first", 40_000); // the relayer is down here
      await twice("Disclose without this check");
      await v.sees("Your wallet shows the request now");
      await new Promise((r) => setTimeout(r, 1_500));
      expect(asked).toHaveLength(1);
    });
  });

  it("F: a second wallet with the same name in reverse-domain form is still offered", () =>
    visit({ chain: company(), route: overview, wallet: wallet(TREASURY) }, async (v) => {
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.sees("Connect Test Wallet");
      // The first one could be any extension that calls itself test.wallet. This is the real one, a moment later.
      await v.page.evaluate(() => {
        const detail = Object.freeze({ info: { uuid: "2", rdns: "test.wallet", name: "Real Wallet", icon: "" }, provider: { request: async () => [] } });
        dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
      });
      await v.sees("Connect Real Wallet", 2_000);
    }));

  it("G: a changed entry in the browser's storage does not make an active permission look ended", async () => {
    const chain = company();
    await visit({ chain, route: overview }, async (v) => {
      await v.sees(checked);
      const id = await v.page.evaluate(() => [...document.querySelectorAll("a")].find((x) => /as your operator/.test(x.getAttribute("aria-label") ?? ""))!.href.split("/").pop()!);
      // Every page of the same github.io account shares this storage. The question is about a permission that never was.
      const ask = { type: "delegation", delegator: TREASURY, delegate: A("nobody"), contract: A("T") };
      const entry = { holder: TREASURY, tx: `0x${(1_002).toString(16).padStart(64, "0")}`, nonce: 1, at: 0, call: { chainId: 97, to: A("T"), data: "0x", text: "" }, finding: { id, account: A("bot"), what: "", short: "" }, ask };
      await v.page.evaluate((x: string) => localStorage.setItem("heimdall.pending", x), JSON.stringify(entry));
      await v.go(`${overview}/finding/${id}`);
      await v.page.reload();
      await v.sees(checked);
      await new Promise((r) => setTimeout(r, 1_000));
      expect(await v.text()).toContain("It can move your T as your operator");
      expect(await v.text()).not.toContain("Ended, confirmed by");
    });
  });
});
