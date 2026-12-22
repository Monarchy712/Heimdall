import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openBench, rejected, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { A, company, TREASURY } from "./world.js";

// P5-D in real browsers: ending a permission with a wallet, and everything that can go wrong with it.
describe("ending a permission", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());
  /** Opens the operator's finding with a connected wallet. */
  const visit = async (o: Omit<Options, "route">, f: (v: Visit) => Promise<void>, connect = true) => {
    const v = await bench.open({ route: `#/a/${TREASURY}`, wallet: wallet(TREASURY), ...o });
    try {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.sees("This account can move your tokens");
      if (connect && v.wallet) await v.click("Connect Test Wallet");
      await f(v);
      expect(v.problems).toEqual([]);
    } finally {
      await v.close();
    }
  };

  it("one click, the chain confirms, and the overview changes at once without a reload (D2, D3)", () =>
    visit({ chain: company() }, async (v) => {
      const loads = v.chain.asked.get("publicnode")!;
      await v.click("End this permission");
      await v.sees(/Ended, confirmed by (BNB Chain's public node|Sentio)/);
      await v.sees("This permission is over"); // only after the newest events were read again
      expect(await v.page.$eval("[data-testid=still]", (e) => e.textContent)).toMatch(/^This permission is over, and we found/);
      await v.click("Back to the overview");
      await v.sees("1 permission you can end now");
      const t = await v.text();
      expect(t.slice(t.indexOf("Can move your tokens"), t.indexOf("Can read your new payments"))).toContain("Nobody else");
      // no reload of the history: a few questions about the transaction itself, and the newest events once more
      const more = v.chain.asked.get("publicnode")! - loads;
      expect(more, `${more} questions`).toBeLessThan(25);
    }));

  it("two in a row: the first one does not come back", () =>
    visit({ chain: company() }, async (v) => {
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await v.click("Back to the overview");
      await v.sees("1 permission you can end now");
      await v.click(/^Review and end/);
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await v.click("Back to the overview");
      await v.sees("Nothing left for you to end");
      expect(await v.text()).toMatch(/Up to block [\d,]+/);
      await v.click("Check again");
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      expect(await v.text()).toContain("Nothing left for you to end");
    }));

  it("events that do not fit to the history: the page reads it again instead of standing still", () => {
    const chain = company();
    chain.badReceipts = true;
    return visit({ chain }, async (v) => {
      await v.click("Back to the overview");
      await v.click(/^Review and end: 0x.*decrypt/);
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await v.click("Back to the overview");
      await v.sees("1 permission you can end now");
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
    });
  });

  it("wrong network: a button switches it, then the fix is there", () =>
    visit({ chain: company(), wallet: wallet(TREASURY, { chainId: 56 }) }, async (v) => {
      await v.sees("Your wallet is on another network");
      expect(await v.text()).not.toContain("End this permission");
      await v.click("Switch to BNB Chain testnet");
      await v.sees("End this permission");
      expect(v.wallet!.asked).not.toContain("eth_sendTransaction");
    }));

  it("the network switch is refused in the wallet", () =>
    visit({ chain: company(), wallet: wallet(TREASURY, { chainId: 56, answer: (m) => (m === "wallet_switchEthereumChain" ? rejected() : undefined) }) }, async (v) => {
      await v.click("Switch to BNB Chain testnet");
      await v.sees("You rejected the request in your wallet");
    }));

  it("wrong account: it says which one is needed, and follows a switch in the wallet", () =>
    visit({ chain: company(), wallet: wallet(A("stranger")) }, async (v) => {
      await v.sees("This is not the treasury's wallet");
      expect(await v.text()).not.toContain("End this permission");
      v.wallet!.account = TREASURY;
      await v.emit("accountsChanged", [TREASURY]);
      await v.sees("End this permission");
    }));

  it("the account changes while the checks run: nothing is sent", async () => {
    let asked = 0;
    const w = wallet(TREASURY, { answer: (m) => (m === "eth_accounts" ? [asked++ ? A("stranger") : TREASURY] : undefined) });
    await visit({ chain: company(), wallet: w }, async (v) => {
      await v.click("End this permission");
      await v.sees("The wallet changed while we checked");
      expect(v.wallet!.asked).not.toContain("eth_sendTransaction");
    });
  });

  it("rejected in the wallet: nothing was sent, and the button is still there", () =>
    visit({ chain: company(), wallet: wallet(TREASURY, { answer: (m) => (m === "eth_sendTransaction" ? rejected() : undefined) }) }, async (v) => {
      await v.click("End this permission");
      await v.sees("You rejected the request in your wallet. Nothing was sent.");
      expect(await v.text()).toContain("End this permission");
    }));

  it("pending, then the page is reloaded, then it gets into a block", async () => {
    const chain = company();
    chain.fate = "stuck";
    let sent: { data: `0x${string}` } | null = null;
    await visit({ chain, wallet: wallet(TREASURY, { answer: (m, p) => void (m === "eth_sendTransaction" && (sent = p[0])) }) }, async (v) => {
      await v.click("End this permission");
      await v.sees("We go on when you come back");
      const hash = (await v.page.$eval("a[href*='/tx/0x'][title], a[href*='/tx/0x']", (e) => (e as HTMLAnchorElement).href)) && `0x${"f1".padStart(64, "0")}`;
      await v.page.reload();
      await v.sees("Wait for a block");
      expect(v.wallet!.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(1);
      chain.mine(hash as `0x${string}`, sent!.data);
      await v.sees("Ended, confirmed by", 12_000);
      expect(await v.page.evaluate(() => localStorage.getItem("heimdall.pending"))).toBeNull();
    });
  });

  it("while it waits, other screens show it, and no second one can be sent", async () => {
    const chain = company();
    chain.fate = "stuck";
    await visit({ chain }, async (v) => {
      await v.click("End this permission");
      await v.sees("We go on when you come back");
      await v.click("Overview");
      await v.sees("A transaction is on its way");
      await v.click(/Review and end: 0x.*as your delegate/);
      await v.sees("Another transaction is on its way");
      expect(await v.text()).not.toContain("End this permission");
    });
  });

  it("takes long: the page says what can be done, and dropped after two minutes", async () => {
    const chain = company();
    chain.fate = "lost";
    await visit({ chain, speed: 25 }, async (v) => {
      await v.click("End this permission");
      await v.sees("This takes longer than usual");
      await v.sees("The transaction was dropped", 15_000);
      expect(await v.text()).toContain("End this permission");
    });
  });

  it("cancelled in the wallet: another transaction took its place", async () => {
    const chain = company();
    chain.fate = "replaced";
    await visit({ chain, speed: 4 }, async (v) => {
      await v.click("End this permission");
      await v.sees("Another transaction took its place", 25_000);
    });
  });

  it("reverted: it failed in its block, and nothing changed", async () => {
    const chain = company();
    chain.fate = "reverted";
    await visit({ chain }, async (v) => {
      await v.click("End this permission");
      await v.sees("The transaction failed");
      expect(await v.text()).toContain("The permission is still there.");
    });
  });

  it("NOT CONFIRMED if nobody independent answers, and it can be asked again", async () => {
    const chain = company();
    const mute = (m: string) => void (m === "eth_sendTransaction" && chain.failures.set("bnbchain", "mute").set("sentio", "mute").set("publicnode", "mute"));
    await visit({ chain, wallet: wallet(TREASURY, { answer: mute }) }, async (v) => {
      await v.click("End this permission");
      await v.sees("NOT CONFIRMED", 12_000);
      expect(await v.text()).not.toContain("Ended, confirmed");
      chain.failures.clear();
      await v.click("Read the chain again");
      await v.sees("This permission is not in the current result");
      await v.click("Back to the overview");
      await v.sees("1 permission you can end now");
    });
  });

  it("without a wallet, and for a multisig: the unsigned call can be copied (D4)", () =>
    visit({ chain: company(), wallet: null }, async (v) => {
      await v.sees("No wallet was found in this browser");
      await v.click(/Copy the unsigned call/);
      const t = await v.text();
      expect(t).toMatch(/BNB Chain testnet \(97\)/);
      expect(t).toMatch(/0x[0-9a-f]{100}/);
      expect(t).toContain("have not tested it with any multisig product");
    }, false));
});
