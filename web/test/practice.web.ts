import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { World } from "../../cli/test/world.js";
import { TOKENS } from "../../cli/core/site.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { openBench, wallet, type Bench, type Visit } from "./bench.js";
import { MockChain } from "./chain.js";
import { E, person } from "./world.js";

// P5-F: a visitor with an empty wallet gives one harmless permission, sees it found, and ends it.
const VISITOR = person("visitor").address.toLowerCase();
const chain = () => {
  const w = new World().transfer(CHAIN.cUSDCMock.toLowerCase(), "client", "shop", E("p1"));
  const cut = w.block + 1;
  w.block += 2;
  // The real list of tokens has it (P5-B1).
  const change = (path: string, v: any) => (path === TOKENS ? { ...v, tokens: { ...v.tokens, [CHAIN.cUSDCMock.toLowerCase()]: { symbol: "cUSDCMock", decimals: 6 } } } : v);
  return new MockChain(w, cut, { change });
};
describe("practice mode", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());
  const visit = async (c: MockChain, f: (v: Visit) => Promise<void>) => {
    const v = await bench.open({ chain: c, route: "", wallet: wallet(VISITOR) });
    try {
      await v.click("Try it with a test wallet");
      await v.sees("Nobody has the key of that address");
      await v.click("Connect Test Wallet");
      await f(v);
      expect(v.problems).toEqual([]);
    } finally {
      await v.close();
    }
  };
  it("gives the permission, finds it in the overview, and ends it", () =>
    visit(chain(), async (v) => {
      await v.click("Give the test permission");
      await v.sees("The permission is given");
      await v.click("Find it in my overview");
      await v.sees("1 permission you can end now");
      expect(await v.text()).toContain("practice address, nobody has its key");
      expect(await v.text()).toContain("Can move any cUSDCMock you receive later");
      await v.click(/^Review and end/);
      await v.click("End this permission");
      await v.sees(/Ended, confirmed by/);
      await v.click("Back to the overview");
      await v.sees("Nothing for you to end");
    }));
  it("without test BNB nothing is sent, and it says where to get some", () => {
    const c = chain();
    c.balance = 0n;
    return visit(c, async (v) => {
      await v.click("Give the test permission");
      await v.sees("This wallet has no test BNB");
      expect(v.wallet!.asked).not.toContain("eth_sendTransaction");
      expect(await v.page.$$eval("a", (l) => l.map((a) => a.href))).toContain("https://www.bnbchain.org/en/testnet-faucet");
    });
  });
  it("a reload while it waits loses nothing", () => {
    const c = chain();
    c.fate = "stuck";
    return visit(c, async (v) => {
      await v.click("Give the test permission");
      await v.sees("You can close this page");
      await v.page.reload();
      await v.sees("Sent:");
      const p = await v.page.evaluate(() => JSON.parse(localStorage.getItem("heimdall.pending")!) as { tx: `0x${string}`; call: { data: `0x${string}` } });
      c.mine(p.tx, p.call.data);
      await v.sees("The permission is given");
    });
  });
});
