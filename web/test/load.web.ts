import { getAddress } from "viem";
import { CHAIN } from "../../cli/lib/chains.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bucketOf } from "../../cli/core/site.js";
import { openBench, type Bench, type Options, type Visit } from "./bench.js";
import { A, company, NEVER, TREASURY } from "./world.js";

// P5-C1 in real browsers: each thing that can go wrong while a treasury loads, and what the person then reads.
describe("loading a treasury", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());
  const visit = async (o: Omit<Options, "route"> & { route?: string }, f: (v: Visit) => Promise<void>) => {
    const v = await bench.open({ route: `#/a/${TREASURY}`, ...o });
    try {
      await f(v);
      expect(v.problems).toEqual([]);
    } finally {
      await v.close();
    }
  };

  it("shows what can be ended first, and says that the chain agrees", () =>
    visit({ chain: company() }, async (v) => {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      const t = await v.text();
      expect(t).toMatch(/2 permissions you can end now/);
      const at = ["Can move your tokens", "Can read your new payments", "Can read only past amounts"].map((h) => t.indexOf(h));
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(at[0]).toBeGreaterThan(0);
      expect(t).not.toMatch(/\bPASS\b/);
      expect(t).toMatch(/can still share an amount/);
    }));

  it("an address without a file, a mixed-case address, and a typing mistake", () =>
    visit({ chain: company(), route: "" }, async (v) => {
      const type = async (s: string) => {
        await v.page.waitForSelector("#address");
        await v.page.$eval("#address", (e) => ((e as HTMLInputElement).value = "", e.dispatchEvent(new Event("input", { bubbles: true }))));
        await v.page.type("#address", s);
        await v.page.keyboard.press("Enter");
      };
      await type("hello");
      await v.sees(/not an address|0x and 40/i);
      const mixed = getAddress(TREASURY);
      const i = [...mixed].findIndex((c, k) => k > 1 && /[a-f]/i.test(c));
      const wrong = mixed.slice(0, i) + (mixed[i] === mixed[i]!.toLowerCase() ? mixed[i]!.toUpperCase() : mixed[i]!.toLowerCase()) + mixed.slice(i + 1);
      await type(wrong);
      await v.sees(/typing mistake|capital/i);
      await type(mixed);
      await v.sees("2 permissions you can end now");
      await v.go(`#/a/${A("nobody")}`);
      await v.sees("Nothing for you to end");
    }));

  it("opened in small letters, a finding opens at once and Back works", () =>
    visit({ chain: company() }, async (v) => {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.sees("This account can move your tokens");
      expect(v.page.url()).toContain(getAddress(TREASURY));
      await v.sees("Proof:");
      await v.click("Back to the overview");
      await v.sees("2 permissions you can end now");
    }));

  it("a wallet that is missing from the snapshot still shows what it allowed since", () =>
    visit({ chain: company({ later: (w) => w.tx((x) => x.operator("T", "newcomer", "bot", NEVER)) }), route: `#/a/${A("newcomer")}` }, async (v) => {
      await v.sees("1 permission you can end now");
      await v.sees(/tokens you receive later|you receive later/);
    }));

  it("a contract address says that it is one", () =>
    visit({ chain: company({ later: (w) => w.transfer("T", "client", "app", "p9") }), route: `#/a/${A("app")}` }, (v) => v.sees("This address is a contract")));

  it("a very large wallet has no file, and the page names the command", () =>
    visit({ chain: company({ change: (p, x) => (p === bucketOf(TREASURY) ? { ...x, holders: { ...x.holders, [TREASURY]: -20_000 } } : x) }) }, async (v) => {
      await v.sees(/too (many|large)/i);
      expect(await v.text()).toContain("npm run heimdall -- scan");
    }));

  it("a browser that cannot unpack the saved history says so, and which ones can (P6-A1)", () =>
    visit({ chain: company(), route: "" }, async (v) => {
      await v.page.evaluateOnNewDocument(() => delete (window as any).DecompressionStream);
      await v.page.reload();
      for (const route of [`#/a/${TREASURY}`, `#/total/${CHAIN.disclosureContracts.at(-1)}/1`]) {
        await v.go(route);
        await v.sees("This browser cannot unpack the saved history, so nothing is shown. Use Chrome 80");
      }
    }));

  it("one provider down: the next one answers, and nothing is missing", async () => {
    const chain = company();
    chain.failures.set("publicnode", "down").set("bnbchain", "busy");
    await visit({ chain }, (v) => v.sees(/confirms (the 1 finding|all \d+ findings)/));
  });

  it("PublicNode too busy and thirdweb silent, as on the live page on 23 Dec 2026: the third one answers (P7-A)", async () => {
    const chain = company();
    chain.failures.set("publicnode", "busy").set("thirdweb", "down");
    await visit({ chain, speed: 6 }, async (v) => {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/, 30_000);
      expect(await v.text()).not.toContain("not up to date");
      expect([...v.hosts]).toContain("bnb-testnet.api.onfinality.io");
    });
  });

  it("every event provider down: old data, said clearly, and no fix can be sent", async () => {
    const chain = company();
    chain.failures.set("publicnode", "down").set("thirdweb", "busy").set("onfinality", "down");
    await visit({ chain, speed: 6 }, async (v) => {
      await v.sees("This is not up to date");
      await v.sees("fixes are switched off");
      expect(await v.text()).toMatch(/as of the saved history/);
      await v.click(/Review and end/);
      await v.sees("Fixes are switched off");
      expect(await v.text()).not.toContain("End this permission");
      chain.failures.clear();
      await v.click("Try again");
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
    });
  });

  it("no provider can check the findings: they are shown, with a warning", async () => {
    const chain = company();
    chain.failures.set("bnbchain", "down").set("sentio", "down").set("publicnode", "down");
    // thirdweb gives the events, so it may not check them too
    await visit({ chain }, (v) => v.sees("No other provider checked these findings", 20_000));
  });

  it("a provider that hides events is not used", async () => {
    const chain = company({ later: (w) => w.tx((x) => x.operator("T", TREASURY, "thief", NEVER)) });
    chain.failures.set("publicnode", "hole");
    await visit({ chain }, (v) => v.sees("3 permissions you can end now"));
  });

  it("nobody is told 'nothing' while the newest events are still on their way", async () => {
    const chain = company({ later: (w) => void w.tx((x) => x.operator("T", "newcomer", "bot2", NEVER)) });
    const real = chain.rpc.bind(chain);
    let go = () => {};
    const gate = new Promise<void>((ok) => (go = ok));
    chain.rpc = async (...a) => (await gate, real(...a));
    const v = await bench.open({ chain, route: `#/a/${A("newcomer")}` });
    try {
      await v.sees("Nothing found so far");
      expect(await v.text()).toContain("in the saved history");
      expect(await v.text()).not.toContain("Nothing for you to end");
      go();
      await v.sees("1 permission you can end now");
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
    } finally {
      await v.close();
    }
  });
  it("the chain does not confirm a finding: marked, never hidden", async () => {
    const chain = company();
    for (const p of ["bnbchain", "sentio"] as const) chain.failures.set(p, "lies");
    await visit({ chain }, async (v) => {
      await v.sees(/does not confirm 1 finding/);
      await v.sees(/does not confirm this/);
    });
  });

  it.each([
    ["the site's data is missing", () => null, /no saved history|not be read|could not/i],
    ["a file is damaged", (p: string, x: any) => (p.startsWith("b/") ? { ...x, events: { ...x.events, hash: "<b>" } } : x), /damaged/i],
  ])("%s", (_what, change, text) =>
    visit({ chain: company({ change }) }, async (v) => {
      await v.sees(text, 15_000);
      expect(await v.text()).not.toMatch(/Nothing left for you to end|Nobody/);
    }));

  it("a symbol or a name with code in it stays text", () =>
    visit({ chain: company({ change: (_p, x) => x && JSON.parse(JSON.stringify(x).replaceAll('"T"', '"<img src=x onerror=alert(1)>"')) }) }, async (v) => {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      expect(await v.text()).toContain("<img src=x onerror=alert(1)>"); // the name arrived on the page
      expect(await v.page.$$eval("img[src='x']", (e) => e.length)).toBe(0);
    }));

  it("asks no host but the known providers, and never the holder's address of the page's own host", () =>
    visit({ chain: company() }, async (v) => {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      for (const h of v.hosts) expect(["bsc-testnet-rpc.publicnode.com", "97.rpc.thirdweb.com", "bsc-testnet.bnbchain.org", "bsc-testnet.rpc.sentio.xyz"]).toContain(h);
    }));
});
