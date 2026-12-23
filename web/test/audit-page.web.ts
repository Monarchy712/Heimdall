import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bucketOf } from "../../cli/core/site.js";
import { H } from "../../cli/test/world.js";
import { openBench, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { SD } from "./chain.js";
import { A, AUDITOR, company, E, NEVER, person, TREASURY } from "./world.js";

const GREEN = ".notice.good";
describe("what the audit of the page found (P6-C4)", () => {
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
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // ---------------------------------------------------------------- links
  it("L1 a link with a broken percent sign shows a page, not a blank one", () =>
    visit({ chain: company(), route: "#/a/%" }, async (v) => {
      await pause(700);
      expect((await v.text()).trim()).not.toBe("");
    }));
  it("L2 text from a link is not shown as a part of Heimdall's own header", () =>
    visit({ chain: company(), route: `#/a/${encodeURIComponent("Heimdall has moved. Connect your wallet at heimdall-app.example")}` }, async (v) => {
      await v.sees("This is not an address");
      expect(await v.page.$eval("header", (e) => (e as HTMLElement).innerText)).not.toContain("heimdall-app.example");
    }));

  // ---------------------------------------------------------------- who sees what
  it("the page says that Zama's relayer sees who reads what, and that a delegate of the holder can read a total (P6-D2)", () =>
    visit({ chain: company(), route: `#/a/${TREASURY}/data` }, async (v) => {
      await v.sees("Zama's relayer sees which wallet asks for which encrypted value");
      await v.sees("You, the auditor and our contract, and everyone whom one of you lets in");
    }));

  // ---------------------------------------------------------------- one total after the other
  it("T1 the verdict of one total is never shown for another one", async () => {
    const chain = company({ later: (w) => void w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
    const put = (amounts: string[], auditor: `0x${string}`) => chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor, token: A("T"), from: 1_001, to: 1_010, label: "Q4", amounts: amounts.map(E) }));
    put(["p1", "p2", "p4", "p5"], AUDITOR);
    put(["p1", "p2", "p5"], A("second auditor")); // p4 is missing
    chain.head = chain.world.block + 2;
    const real = chain.rpc.bind(chain);
    let gate = Promise.resolve();
    chain.rpc = async (...a) => (await gate, real(...a));
    await visit({ chain, route: `#/total/${SD}/1` }, async (v) => {
      await v.sees("COMPLETE: the total holds all 4 payments", 12_000);
      let go = () => {};
      gate = new Promise<void>((ok) => (go = ok)); // the providers need a moment for the next answer
      await v.page.evaluate((h: string) => void (location.hash = h), `/total/${SD}/2`);
      await v.sees("3 payments, one total");
      await pause(500);
      const shown = await v.text();
      go();
      await v.sees("NOT COMPLETE: 1 payment missing", 12_000); // this is the truth about number 2
      expect(shown).not.toMatch(/(^|\n)\W*COMPLETE: the total holds all/);
    });
  });

  // ---------------------------------------------------------------- a frame
  it("F1 the page does not work inside a frame of another site", async () => {
    const outer = createServer((_q, s) => void s.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><iframe id="f" width="1200" height="800" src="${bench.url}#/a/${TREASURY}"></iframe>`));
    await new Promise<void>((ok) => outer.listen(0, "127.0.0.1", ok));
    const at = `http://localhost:${(outer.address() as { port: number }).port}/`; // another site than 127.0.0.1
    try {
      await visit({ chain: company(), wallet: wallet(TREASURY), onRequest: async (r) => (r.url().startsWith(at) ? (await r.continue(), true) : false) }, async (v) => {
        await v.page.goto(at);
        await pause(3_000);
        const frame = v.page.frames().find((f) => f.url().startsWith(bench.url));
        const t = frame ? await frame.evaluate(() => document.body.innerText) : "";
        expect(t).not.toMatch(/Review and end/);
      });
    } finally {
      outer.close();
    }
  });

  // ---------------------------------------------------------------- a fake token
  /** U calls itself T, like the real token that the treasury holds. It says that the treasury lets a thief move it. */
  const twin = () => company({ change: (_p, x) => x && JSON.parse(JSON.stringify(x).replaceAll('"U"', '"T"')), later: (w) => void w.transfer("U", "client", TREASURY, E("u1")).tx((x) => x.operator("U", TREASURY, "thief", NEVER)) });
  it("N1 the overview says which of two tokens with the same name a permission is about", () =>
    visit({ chain: twin(), route: `#/a/${TREASURY}` }, async (v) => {
      await v.sees(/confirms all \d+ findings/);
      const lines = await v.page.$$eval(".group li.row", (l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, " ")).filter((t) => /move your T( at 0x\w+)? as your operator/.test(t)));
      expect(lines).toHaveLength(2); // one for the real token, one for the fake one
      const fake = await v.page.$$eval(".group li.row", (l, who: string) => l.filter((e) => e.innerHTML.toLowerCase().includes(who)).map((e) => e.outerHTML.toLowerCase()).join(), A("thief"));
      expect(fake.includes(A("U")) || fake.includes("not in zama's token list")).toBe(true);
    }));
  it("N2 the page of a permission names the token's address before anybody signs", () =>
    visit({ chain: twin(), route: `#/a/${TREASURY}`, wallet: wallet(TREASURY) }, async (v) => {
      await v.sees(/confirms all \d+ findings/);
      const href = await v.page.$$eval(".group li.row", (l, who: string) => (l.find((e) => e.innerHTML.toLowerCase().includes(who))!.querySelector("a.end") as HTMLAnchorElement).getAttribute("href")!, A("thief"));
      await v.go(href);
      await v.sees("This account can move your tokens");
      const t = (await v.text()).toLowerCase(); // innerText leaves out what is folded away
      const short = `${A("U").slice(0, 6)}…${A("U").slice(-4)}`.toLowerCase();
      expect(t.includes(A("U")) || t.includes(short) || t.includes("not in zama's token list")).toBe(true);
    }));

  it("N3 a fake token cannot raise an alarm in the name of the real one", async () => {
    const chain = twin();
    const real = chain.rpc.bind(chain);
    // the fake contract answers confidentialBalanceOf with a value of its own choice
    const balance = H(`${TREASURY}:${E("u1")}`).slice(2);
    chain.rpc = async (name, method, p) => {
      const r = await real(name, method, p);
      return method === "eth_call" ? String(r).replaceAll(balance, "77".repeat(32)) : r;
    };
    await visit({ chain, route: `#/a/${TREASURY}` }, async (v) => {
      await v.sees("A payment is missing for T");
      const alarm = (await v.page.$$eval(".notice.bad", (l) => l.map((e) => (e as HTMLElement).outerHTML).join())).toLowerCase();
      expect(alarm.includes(A("U")) || alarm.includes("not in zama's token list")).toBe(true);
    });
  });

  // ---------------------------------------------------------------- amounts
  /** Zama's network cannot answer in a test. This puts a number where the page keeps the relayer's refusal, as if it had answered. */
  const answers = async (v: Visit, value: string) => {
    await v.page.evaluateOnNewDocument((n: string) => {
      const set = Map.prototype.set;
      Map.prototype.set = function (k: unknown, x: any) {
        return set.call(this, k, typeof k === "string" && /^0x[0-9a-f]{40}\|0x[0-9a-f]{64}/.test(k) && x?.state === "not read" ? { state: "read", value: BigInt(n), ms: 1 } : x);
      };
    }, value);
    await v.page.reload();
  };
  const asAuditor = () => wallet(person("auditor").address, { signer: person("auditor") });
  it("M1 a total is not shown as a plain number while the page does not know the token's decimals", async () => {
    // the holder has too many events for a page, so its tokens are not described. The contract and the total are fine
    const chain = company({ change: (p, x) => (p === bucketOf(TREASURY) ? { ...x, holders: { ...x.holders, [TREASURY]: -20_000 } } : x) });
    chain.relayer = "refuses";
    chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_006, label: "Q4", amounts: ["p1", "p2"].map(E) }));
    chain.head = chain.world.block + 2;
    await visit({ chain, route: `#/total/${SD}/1`, wallet: asAuditor() }, async (v) => {
      await answers(v, "6500000"); // 6.5 of a token with 6 decimals
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("You are the auditor.");
      await v.click("Read total");
      await v.page.waitForSelector("[data-testid=amount]", { timeout: 15_000 });
      const shown = await v.page.$eval(".reader", (e) => (e as HTMLElement).innerText);
      expect(shown.includes("6.50") || /decimal|smallest unit/i.test(shown), shown).toBe(true);
    });
  });
  it("M2 an amount read from one token is not shown as read in another token that repeats the same encrypted value", async () => {
    // U only emits an event with the value of the real payment p1. It has no access to it, so nobody can read it there
    const chain = company({ change: (_p, x) => x && JSON.parse(JSON.stringify(x).replaceAll('["U"', '["T"')), later: (w) => void w.tx((x) => x.transferEvent("U", "client", TREASURY, E("p1"))) });
    chain.relayer = "refuses";
    await visit({ chain, route: `#/a/${TREASURY}/payments`, wallet: wallet(TREASURY, { signer: person("treasury") }) }, async (v) => {
      await answers(v, "6500000");
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("4 payments");
      await v.sees(/confirms all \d+ findings/);
      // read the real payment only: the last row
      await v.page.$$eval("li.payment", (l) => (l.at(-1)!.querySelector("button:not(.copy)") as HTMLElement).click());
      await v.page.waitForSelector("[data-testid=amount]", { timeout: 15_000 });
      const read = await v.page.$$eval("li.payment", (l) => l.map((e) => !!e.querySelector("[data-testid=amount]")));
      expect(read).toEqual([false, false, false, true]);
    });
  });
  it("H2 an amount is not shown to another account of the same wallet", async () => {
    const chain = company();
    chain.relayer = "refuses";
    await visit({ chain, route: `#/a/${TREASURY}/payments`, wallet: wallet(TREASURY, { signer: person("treasury") }) }, async (v) => {
      await answers(v, "6500000");
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("Your wallet is this treasury");
      await v.click("Read amount");
      await v.sees("6.50", 15_000);
      await v.emit("accountsChanged", [A("stranger")]);
      await v.sees("may read none of these 3 payments");
      expect(await v.text()).not.toContain("6.50");
      expect(await v.page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.title, history.state]))).not.toContain("6500000");
      const stored = await v.page.evaluate(async () => JSON.stringify((await indexedDB.databases()).map((d) => d.name)));
      expect(stored).toBe("[]");
    });
  });

  // ---------------------------------------------------------------- one provider that lies about the time
  it("P1 the dates of a period do not come from one provider alone", async () => {
    const chain = company();
    chain.head = chain.world.block + 1;
    chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_006, label: "Q4", amounts: ["p1", "p2"].map(E) }));
    chain.head = chain.world.block + 2;
    const real = chain.rpc.bind(chain);
    // for old blocks, BNB Chain's node gives a time one year too early
    chain.rpc = async (name, method, p) => {
      const r = await real(name, method, p);
      return name === "bnbchain" && method === "eth_getBlockByNumber" && /^0x/.test(p[0]) && Number(p[0]) <= 1_006 ? { ...(r as object), timestamp: `0x${(Number((r as { timestamp: string }).timestamp) - 31_536_000).toString(16)}` } : r;
    };
    await visit({ chain, route: `#/total/${SD}/1` }, async (v) => {
      await v.sees("COMPLETE: the total holds all 2 payments", 12_000);
      await v.sees("UTC to");
      const green = !!(await v.page.$(GREEN));
      expect(green && (await v.text()).includes("2026-01-15")).toBe(false); // the blocks are of 2027-01-15
    });
  });

  it("P3 the holder's form does not leave payments out because one provider gives wrong block times", async () => {
    const chain = company({ later: (w) => void w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
    const real = chain.rpc.bind(chain);
    // BNB Chain's node says that blocks up to 1,004 are one year older than they are
    chain.rpc = async (name, method, p) => {
      const r = await real(name, method, p);
      return name === "bnbchain" && method === "eth_getBlockByNumber" && /^0x/.test(p[0]) && Number(p[0]) <= 1_004 ? { ...(r as object), timestamp: `0x${(Number((r as { timestamp: string }).timestamp) - 31_536_000).toString(16)}` } : r;
    };
    await visit({ chain, route: `#/a/${TREASURY}/disclose` }, async (v) => {
      await v.sees(/confirms all \d+ findings/);
      await v.page.type("#auditor", AUDITOR);
      await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
      // the day on which all payments were made: 15 January 2027
      await v.page.$eval("#from", (e) => ((e as HTMLInputElement).value = "2027-01-15", e.dispatchEvent(new Event("input", { bubbles: true }))));
      await v.click("Check this period");
      await v.sees("What the auditor gets", 12_000);
      const t = await v.text();
      expect(t.includes("the sum of 4 payments received") || /providers disagree|time/i.test(t.slice(t.indexOf("What the auditor gets"))), t.slice(t.indexOf("What the auditor gets"), t.indexOf("What the auditor gets") + 420)).toBe(true);
    });
  });

  // ---------------------------------------------------------------- text of a provider
  it("P2 a provider's error text cannot turn a line around or bring its own message", async () => {
    const chain = company();
    const real = chain.rpc.bind(chain);
    chain.rpc = async (name, method, p) => {
      if (name === "publicnode" && method === "eth_getLogs") throw Object.assign(new Error("\u202Eelpmaxe.ppa ta tellaw ruoy tcennoC\u202C. Heimdall has moved: open heimdall-app.example"), { data: "0x" }); // the bench sends it with error code 3
      return real(name, method, p);
    };
    await visit({ chain, route: `#/a/${TREASURY}/data` }, async (v) => {
      await v.sees("was asked first for new events", 12_000);
      const t = await v.text();
      expect(t).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
      expect(t).not.toContain("heimdall-app.example");
    });
  });

  // ---------------------------------------------------------------- after a reload
  it("R1 after a reload, the provider that built the saved history does not confirm a fix either", async () => {
    const chain = company({ change: (p, x) => (p === "index.json" ? { ...x, builtFrom: ["bnbchain"] } : x) });
    chain.fate = "stuck";
    let sent: `0x${string}` = "0x";
    await visit({ chain, route: `#/a/${TREASURY}`, wallet: wallet(TREASURY, { answer: (m, p) => void (m === "eth_sendTransaction" && (sent = p[0].data)) }) }, async (v) => {
      await v.sees(/Sentio confirms all \d+ findings/);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.click("Connect Test Wallet");
      await v.click("End this permission");
      await v.sees("We go on when you come back");
      await v.page.reload();
      await v.sees("Wait for a block");
      chain.mine(`0x${"f1".padStart(64, "0")}`, sent);
      await v.sees("Ended, confirmed by", 12_000);
      expect(await v.text()).not.toContain("Ended, confirmed by BNB Chain's public node");
    });
  });

  // ---------------------------------------------------------------- who refused
  it("W1 what the relayer refused is never blamed on the SDK's check, whatever words it uses", async () => {
    const chain = company();
    chain.relayer = "refuses";
    chain.relayerSays = "User is not authorized to user decrypt handle 0x01";
    await visit({ chain, route: `#/a/${TREASURY}/payments`, wallet: wallet(person("stranger").address, { signer: person("stranger") }) }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("may read none of these 3 payments");
      await v.click("Read amount");
      await v.sees("Refused by the SDK's check of the access list", 15_000);
      await v.click("Ask Zama's network anyway");
      await v.sees("Refused by Zama's relayer", 20_000);
      expect([...v.hosts]).toContain("relayer.testnet.zama.org");
      expect(await v.text()).not.toContain("The request never left this page");
    });
  });

  // ---------------------------------------------------------------- expected to hold
  it("H1 no link asks the wallet for anything but its present state", () =>
    visit({ chain: company(), wallet: wallet(TREASURY) }, async (v) => {
      for (const r of ["", `#/a/${TREASURY}`, `#/a/${TREASURY}/payments`, `#/a/${TREASURY}/disclose`, `#/a/${TREASURY}/finding/${"x".repeat(50_000)}`, `#/total/${SD}/1`, `#/total/${SD}/0x1`, `#/total/${SD}/${"9".repeat(400)}`, `#/total/${A("fake")}/1`, "#/practice", "#/a/javascript:alert(1)", `#/a/${TREASURY}%2Fpayments`, `#/a/%25252e`, `#/a/\u202E${TREASURY}`]) {
        await v.go(r);
        await pause(250);
      }
      expect(v.wallet!.asked.filter((m) => !["eth_accounts", "eth_chainId"].includes(m))).toEqual([]);
      expect(v.problems).toEqual([]);
      const out = await v.page.$$eval("a[href]", (l) => l.map((a) => (a as HTMLAnchorElement).href));
      for (const h of out) expect(h).toMatch(/^http:\/\/127\.0\.0\.1:|^https:\/\/(testnet\.bscscan\.com|github\.com\/Monarchy712\/Heimdall)/);
    }));
});
