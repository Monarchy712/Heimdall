import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { World } from "../../cli/test/world.js";
import { siteOf } from "../../cli/test/mocksite.js";
import { DISCLOSED, TOKENS } from "../../cli/core/site.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { openBench, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { MockChain, SD } from "./chain.js";
import { A, AUDITOR, company, E, NEVER, person, TREASURY } from "./world.js";

const checked = /confirms (the 1 finding|all \d+ findings)/;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const overview = `#/a/${TREASURY}`;
const VISITOR = person("visitor").address.toLowerCase() as `0x${string}`;
const practiceChain = () => {
  const w = new World().transfer(CHAIN.cUSDCMock.toLowerCase(), "client", "shop", E("p1"));
  const cut = w.block + 1;
  w.block += 2;
  const change = (path: string, v: any) => (path === TOKENS ? { ...v, tokens: { ...v.tokens, [CHAIN.cUSDCMock.toLowerCase()]: { symbol: "cUSDCMock", decimals: 6 } } } : v);
  return new MockChain(w, cut, { change });
};
/** Every provider's newest final block stays where it is now, while the chain goes on. */
const finalStands = (chain: MockChain) => {
  const real = chain.rpc.bind(chain);
  const at = chain.head;
  chain.rpc = async (name, method, p) => (method === "eth_getBlockByNumber" && p[0] === "finalized" ? real(name, method, [`0x${at.toString(16)}`, false]) : real(name, method, p));
};
const eventsDown = (chain: MockChain) => void chain.failures.set("publicnode", "down").set("thirdweb", "down").set("onfinality", "down");

describe("what it says in every state", () => {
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

  it("B6 the page does not say that a provider confirmed a permission that it never asked about", async () => {
    const chain = practiceChain();
    finalStands(chain); // the transaction is in the newest block, and that one is not final yet
    await visit({ chain, route: "#/practice", wallet: wallet(VISITOR) }, async (v) => {
      await v.click("Connect Test Wallet");
      await v.click("Give the test permission");
      await v.sees("The permission is given");
      await v.click("Find it in my overview");
      await v.sees("1 permission you can end now");
      await pause(3_000);
      const t = await v.text();
      const said = { status: /[^.]*confirms the 1 finding/.exec(t)?.[0].trim() ?? null, row: /the contract did not answer/.exec(t)?.[0] ?? null };
      expect(JSON.stringify(said)).toBe(JSON.stringify({ status: null, row: null }));
    });
  });

  it("B7 the practice page does not say that the permission is given after it was ended", async () => {
    await visit({ chain: practiceChain(), route: "#/practice", wallet: wallet(VISITOR) }, async (v) => {
      await v.click("Connect Test Wallet");
      await v.click("Give the test permission");
      await v.sees("The permission is given");
      await v.click("Find it in my overview");
      await v.click(/^Review and end/);
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await v.go("#/practice");
      await v.sees("Give a harmless permission, find it, and end it");
      const t = await v.text();
      expect({ given: t.includes("The permission is given"), again: t.includes("Give the test permission") }).toEqual({ given: false, again: true });
    });
  });

  it("B9 text from a link does not stand in one of the page's own sentences", () =>
    visit({ chain: company(), route: `#/total/${SD}/${encodeURIComponent("1: go to evil.example ")}` }, async (v) => {
      await v.sees(/no such total/i);
      expect(await v.page.$eval("main", (e) => (e as HTMLElement).innerText)).not.toContain("evil.example");
    }));
  it("B9b a link cannot turn the page's own sentence around", () =>
    visit({ chain: company(), route: `#/total/${SD}/${encodeURIComponent("\u202E1")}` }, async (v) => {
      await v.sees(/no such total/i);
      expect(await v.text()).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
    }));

  it("B10 a link to a new permission: 'Nothing to do here' is not said while the newest events are missing", async () => {
    const chain = company({ later: (w) => void w.tx((x) => x.operator("T", TREASURY, "thief", NEVER)) });
    let href = "";
    await visit({ chain, route: overview }, async (v) => {
      await v.sees("3 permissions you can end now");
      href = await v.page.$$eval("a.end", (l, who) => l.find((a) => a.getAttribute("aria-label")!.toLowerCase().includes(who as string))!.getAttribute("href")!, A("thief"));
    });
    eventsDown(chain);
    await visit({ chain, route: href }, async (v) => {
      await v.sees("This is not up to date", 20_000);
      const t = await v.text();
      expect({ nothing: t.includes("Nothing to do here"), ended: t.includes("It may have ended, or the link belongs to another address.") }).toEqual({ nothing: false, ended: false });
    });
  });

  it("B11 'no payments' is not said while the newest events are missing", async () => {
    const chain = company({ later: (w) => void w.transfer("T", "client", "newcomer", E("n1")).transfer("T", "client", "newcomer", E("n2")) });
    eventsDown(chain);
    const said: string[] = [];
    await visit({ chain, route: `#/a/${A("newcomer")}/payments` }, async (v) => {
      await v.sees("This is not up to date", 20_000);
      said.push(await v.page.$eval("h1", (e) => e.textContent!));
      await v.go(`#/a/${A("newcomer")}/disclose`);
      await v.sees("disclose");
      await pause(500);
      said.push(await v.page.$eval(".lead", (e) => e.textContent!));
    });
    expect(said.filter((s) => /^No payments yet$|and this address has none\.$/.test(s))).toEqual([]);
  });

  it("B11b payments that are newer than the saved history can be put into a total: the form knows their token", async () => {
    const chain = company({ later: (w) => void w.transfer("T", "client", "newcomer", E("n1")).transfer("T", "client", "newcomer", E("n2")) });
    await visit({ chain, route: `#/a/${A("newcomer")}/disclose` }, async (v) => {
      await v.sees("Show an auditor the total");
      await v.page.type("#auditor", AUDITOR);
      await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
      const token = await v.page.$eval("#token", (e) => ({ value: (e as HTMLSelectElement).value, shown: (e as HTMLSelectElement).selectedIndex }));
      await v.click("Check this period");
      await pause(1_500);
      const page = await v.text();
      expect({ token, answered: /What the auditor gets|too much away|There is no payment|choose|which token/i.test(page) }).toEqual({ token: { value: A("T"), shown: 0 }, answered: true });
    });
  });

  it("B12 'it can read these amounts' is said only if the access list allows it", () =>
    visit({ chain: company({ later: (w) => void w.tx((x) => x.transferEvent("U", "client", TREASURY, E("not mine"))) }), route: `${overview}/payments`, wallet: wallet(TREASURY) }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("4 payments");
      await v.sees(checked);
      expect(await v.text()).not.toContain("Your wallet is this treasury, so it can read these amounts.");
    }));

  it("B13 'Skip to the content' moves the focus on the first page too", () =>
    visit({ chain: company(), route: "" }, async (v) => {
      await v.sees("See who can move");
      await v.page.keyboard.press("Tab");
      expect(await v.page.evaluate(() => document.activeElement?.textContent)).toBe("Skip to the content");
      await v.page.keyboard.press("Enter");
      await pause(200);
      expect(await v.page.evaluate(() => document.activeElement?.tagName)).toBe("H1");
    }));

  it("B15 a page that stayed open for two days gets the newer saved history", async () => {
    const chain = company();
    await visit({ chain, route: overview }, async (v) => {
      await v.sees(checked);
      const days = 230_000;
      chain.head += days;
      chain.world.block = chain.head;
      chain.world.tx((x) => x.allow("app", "somebody", "zz"));
      chain.head = chain.world.block + 2;
      // the job has run every hour, so the site is up to date
      const base = siteOf(chain.world, chain.head - 1);
      (chain as { site: unknown }).site = async (path: string) => (path === DISCLOSED ? { block: chain.head - 1, logs: [] } : base(path as never));
      await v.page.evaluate((ms: number) => {
        const d = Date.now.bind(Date);
        Date.now = () => d() + ms;
      }, days * 1000);
      await v.click("Check again");
      await v.sees(/not up to date|Up to block 23\d,\d\d\d/, 15_000);
      if ((await v.text()).includes("not up to date")) await v.click("Try again");
      await pause(3_000);
      const open = await v.text();
      const clock = v.page.evaluateOnNewDocument((ms: number) => {
        const d = Date.now.bind(Date);
        Date.now = () => d() + ms;
      }, days * 1000);
      await clock;
      await v.page.reload();
      await v.sees(checked, 15_000); // a reload is all that it needs
      expect(/The saved history is more than a day old[^.]*\./.exec(open)?.[0] ?? null).toBeNull();
    });
  });

  it("B17 'Reading the newest events' is not said for ever when nothing is read any more", async () => {
    const chain = company();
    finalStands(chain);
    await visit({ chain, route: overview, wallet: wallet(TREASURY), speed: 4 }, async (v) => {
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.click("Connect Test Wallet");
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await pause(9_000);
      const before = [...chain.asked.values()].reduce((a, b) => a + b, 0);
      await pause(4_000); // 16 s of the page's clock
      const after = [...chain.asked.values()].reduce((a, b) => a + b, 0);
      const t = await v.text();
      expect({ reads: after > before, says: t.includes("Reading the newest events, to see what else this account can do") }).not.toEqual({ reads: false, says: true });
    });
  });

  it("B18 a computer whose clock is 15 minutes fast is told about its clock", async () => {
    await visit({ chain: company(), route: "" }, async (v) => {
      await v.page.evaluateOnNewDocument(() => {
        const d = Date.now.bind(Date);
        Date.now = () => d() + 15 * 60_000;
      });
      await v.page.reload();
      await v.go(overview);
      await v.sees("This is not up to date", 20_000);
      const t = await v.text();
      expect(t, /PublicNode: [^.]*\./.exec(t)?.[0]).toMatch(/clock/);
    });
  });

  it("B21 a total that was finished while its page was open: 'Check again' shows it", async () => {
    const chain = company({ later: (w) => void w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
    const put = (closed: boolean) => chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_010, label: "Q4", amounts: ["p1", "p2", "p4", "p5"].map(E), closed }));
    put(false);
    chain.head = chain.world.block + 2;
    await visit({ chain, route: `#/total/${SD}/1` }, async (v) => {
      await v.sees("NOT FINISHED: there is no total yet", 12_000);
      const old = chain.totals.length;
      chain.world.block = chain.head;
      chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_010, label: "Q4", amounts: ["p1", "p2", "p4", "p5"].map(E), id: 1n }));
      chain.totals.splice(old, 2); // only the event that closes it is new
      chain.head = chain.world.block + 2;
      await v.click("Check again");
      await v.sees(checked, 12_000);
      await pause(3_000);
      const t = await v.text();
      expect(t).not.toContain("NOT FINISHED");
      expect(t).not.toContain("The holder has not finished it");
    });
  });

  it("B25 'read just now' is not said about an answer that is hours old", async () => {
    await visit({ chain: company(), route: `${overview}/data` }, async (v) => {
      await v.sees(/up to block [\d,]+, read from/);
      await v.page.evaluate(() => {
        const d = Date.now.bind(Date);
        Date.now = () => d() + 5 * 3_600_000;
      });
      await v.go(overview);
      await v.sees("5 hours ago");
      await v.go(`${overview}/data`);
      await v.sees("About this data");
      await pause(300);
      expect(await v.text()).not.toContain("read just now");
    });
  });
});
