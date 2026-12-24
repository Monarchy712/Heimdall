import { encodeEventTopics, getAddress } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DISCLOSURE_ABI } from "../../cli/lib/abi.js";
import type { Hex } from "../../cli/lib/rpc.js";
import { openBench, rejected, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { raw } from "../../cli/test/mocksite.js";
import { encode } from "../../cli/test/world.js";
import { SD } from "./chain.js";
import { A, AUDITOR, company, E, FOREVER, person, TREASURY } from "./world.js";

/** What the screens of a total say, in states that the other tests do not visit. */
describe("the sentences on the page", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());
  const visit = async (o: Options, f: (v: Visit) => Promise<void>) => {
    const v = await bench.open(o);
    try {
      if (v.wallet) await v.click(/^Connect (Test Wallet|wallet)$/);
      await f(v);
    } finally {
      await v.close();
    }
  };
  const as = (name: "treasury" | "auditor", o = {}) => wallet(person(name).address, { signer: person(name), ...o });
  type W = ReturnType<typeof company>["world"];
  const busy = (later?: (w: W) => void) => company({ later: (w) => (w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")), later?.(w)) });
  const total = `#/total/${SD}/1`;
  const chainWith = (amounts: string[], o: { closed?: boolean; before?: (w: W) => void; after?: (w: W) => void } = {}) => {
    const chain = busy(o.before);
    const last = chain.world.block;
    chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: last, label: "Q4 income", amounts: amounts.map(E), closed: o.closed }));
    o.after?.(chain.world);
    chain.head = chain.world.block + 2;
    return chain;
  };
  const notice = (v: Visit) => v.page.$eval(".notice .notice-title", (e) => e.parentElement!.innerText);

  it("a mint that is in the total is not called 'not in the total', and the verdict is not green", () =>
    visit({ chain: chainWith(["p1", "p2", "p4", "p5", "mint"], { before: (w) => w.transfer("T", "0", TREASURY, E("mint")) }), route: total }, async (v) => {
      await v.sees(/COMPLETE/, 15_000);
      const t = await notice(v);
      expect.soft(t).not.toMatch(/mint or burn in the period is not a payment and not in the total/);
      expect.soft(t).not.toMatch(/and nothing else/);
      expect.soft(await v.page.$(".notice.good")).toBeNull();
    }));
  it("money that the holder sent to itself is named where the verdict is", () =>
    visit({ chain: chainWith(["p1", "p2", "p4", "p5", "self"], { before: (w) => w.transfer("T", TREASURY, TREASURY, E("self")) }), route: total }, async (v) => {
      await v.sees(/COMPLETE/, 15_000);
      expect(await notice(v)).toMatch(/itself/);
    }));
  it("does not promise a refusal for a payment that the auditor can read", () =>
    visit({ chain: chainWith(["p1", "p2", "p4", "p5"], { after: (w) => w.tx((x) => x.allow(TREASURY, AUDITOR, E("p2"))) }), route: total, wallet: as("auditor") }, async (v) => {
      await v.sees("The auditor can read 1 of the 4 payments in this total directly", 15_000);
      const t = await v.text();
      expect.soft(t).not.toContain("The payments in it stay encrypted");
      expect.soft(t).not.toMatch(/Try it: .* and then refuses/);
    }));
  it.each(["open", "cancelled"])("does not say that a total was shown to the auditor when it is %s", async (state) => {
    const chain = chainWith(["p1", "p2"], { closed: false });
    if (state === "cancelled") chain.totals.push([chain.world.block, 0, 109, chain.totals.at(-1)![3], SD, encodeEventTopics({ abi: DISCLOSURE_ABI, eventName: "Cancelled", args: { id: 1n } } as never) as Hex[], "0x"]);
    await visit({ chain, route: total }, async (v) => {
      await v.sees(state === "open" ? "NOT FINISHED" : "CANCELLED", 15_000);
      const t = await v.text();
      expect.soft(t).not.toMatch(/shown to the auditor/);
      expect.soft(t).not.toContain("The total gives the auditor no access");
    });
  });
  it("shows the whole address of the holder to the auditor: the first and last 4 characters can be copied", () =>
    visit({ chain: chainWith(["p1", "p2", "p4", "p5"]), route: total }, async (v) => {
      await v.sees(/COMPLETE/, 15_000);
      expect(await v.text()).toContain(getAddress(TREASURY));
    }));
  it("says why a payment is called missing although its amount is in the total", () =>
    visit({ chain: chainWith(["p1", "p2", "p4", "p5"], { before: (w) => w.tx((x) => x.allow("T", "T", E("b2")).allow("T", TREASURY, E("b2")).allow("T", TREASURY, E("p1")).transferEvent("T", "client", TREASURY, E("p1"))) }), route: total }, async (v) => {
      await v.sees("NOT COMPLETE", 15_000);
      expect.soft(await notice(v)).toMatch(/twice|2 times|same encrypted amount/);
      expect.soft(await notice(v)).toMatch(/1 payment missing/);
    }));
  it("a public payment is left out of the total, and the list of payments says why anybody can read it", () =>
    visit({ chain: chainWith(["p1", "p2", "p4"], { before: (w) => w.tx((x) => x.open("shop", E("p5"))) }), route: total, wallet: as("auditor") }, async (v) => {
      await v.sees("1 more payment in the period is not in the total, because the auditor can read it directly", 15_000);
      await v.go(`#/a/${TREASURY}/payments`);
      await v.sees(/may read (none|\d+) of these \d+ payments/);
      expect(await v.text()).toMatch(/1 amount of these is public: anybody can ask Zama's network for it, but not on this page/);
    }));

  it("one provider that invents an access cannot make a total with a missing payment green", async () => {
    const chain = chainWith(["p1", "p2", "p4"]); // the holder left out p5
    const { rpc } = chain;
    const e = chain.world.events.findLast((x) => x.kind === "allow")!;
    chain.rpc = async (name, method, p) => {
      const r = await rpc.call(chain, name, method, p);
      const acl = method === "eth_getLogs" && name === "publicnode" && !p[0].topics.length && Number(p[0].toBlock) >= chain.world.block + 1;
      return acl ? [...(r as object[]), raw(encode({ ...e, block: chain.world.block + 1, log: 0, hash: `0x${"ab".repeat(32)}`, caller: TREASURY, account: AUDITOR, handle: E("p5") } as never))] : r;
    };
    await visit({ chain, route: total }, async (v) => {
      await v.sees(/COMPLETE|NOT CONFIRMED/, 15_000);
      await new Promise((r) => setTimeout(r, 1_000));
      expect.soft(await notice(v)).not.toMatch(/COMPLETE: the total holds all/);
      expect.soft(await v.page.$(".notice.good")).toBeNull();
    });
  });

  it("a delegate of the payer, who 'may read' a payment, is not asked for as the holder's delegate", async () => {
    const reader = person("reader");
    const chain = busy((w) => w.tx((x) => x.delegate("client", reader.address.toLowerCase(), "T", FOREVER)));
    chain.relayer = "refuses"; // whoever comes as far as the relayer passed the check of the access list
    await visit({ chain, route: `#/a/${TREASURY}/payments`, wallet: wallet(reader.address, { signer: reader }) }, async (v) => {
      await v.sees("may read 3 of these 5 payments", 15_000); // p1, p2 and p4 came from the client
      const nth = await v.page.evaluate(() => [...document.querySelectorAll(".payment")].findIndex((x) => /Received from\s+0x215E/i.test((x as HTMLElement).innerText)));
      await v.page.evaluate((n) => [...document.querySelectorAll<HTMLElement>(".payment")][n]!.querySelector<HTMLElement>("button")!.click(), nth);
      await v.sees(/Refused by|not a refusal/, 30_000);
      expect(await notice(v)).toMatch(/Refused by Zama's relayer/);
    });
  });

  const fill = async (v: Visit, auditor: string) => {
    await v.page.waitForSelector("#auditor");
    await v.sees(/confirms (the 1 finding|all \d+ findings)/);
    await v.page.type("#auditor", auditor);
    await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
    await v.click("Check this period");
  };
  const disclose = `#/a/${TREASURY}/disclose`;
  it("the second confirmation is rejected: says what the first one left behind", () => {
    let n = 0;
    return visit({ chain: busy(), route: disclose, wallet: as("treasury", { answer: (m: string) => (m === "eth_sendTransaction" && ++n === 2 ? rejected() : m === "eth_signTypedData_v4" ? rejected() : undefined) }) }, async (v) => {
      await fill(v, AUDITOR);
      await v.click("Disclose this total");
      await v.click("Disclose without this check");
      await v.sees("You rejected the request in your wallet", 15_000);
      const t = await v.text();
      expect(v.chain.world.events.filter((e) => e.kind === "allow" && e.account === SD)).toHaveLength(4); // the first one is on chain, for good
      expect.soft(t).not.toMatch(/^Nothing was sent/m);
      expect.soft(t).toMatch(/permanent|may use|can use|delegate for this contract/);
    });
  });
  it("a total that no provider has seen for two minutes can still get into a block: the page does not promise that nothing was disclosed", async () => {
    let n = 0;
    const chain = busy();
    await visit({ chain, route: disclose, speed: 40, wallet: as("treasury", { answer: (m: string) => (m === "eth_sendTransaction" && ++n === 2 ? void (chain.fate = "lost") : m === "eth_signTypedData_v4" ? rejected() : undefined) }) }, async (v) => {
      await fill(v, AUDITOR);
      await v.click("Disclose this total");
      await v.click("Disclose without this check");
      await v.sees("The transaction was dropped", 30_000);
      expect(await v.text()).toMatch(/can still|may still|cancel it/);
    });
  });
  it("after the total is done, the button to send the same total is gone", () =>
    visit({ chain: busy(), route: disclose, wallet: as("treasury", { answer: (m: string) => (m === "eth_signTypedData_v4" ? rejected() : undefined) }) }, async (v) => {
      await fill(v, AUDITOR);
      await v.click("Disclose this total");
      await v.click("Disclose without this check");
      await v.sees("The auditor can read the total now", 15_000);
      await new Promise((r) => setTimeout(r, 500));
      expect(await v.text()).not.toContain("Disclose this total");
    }));
  it("does not say that fewer than 2 payments are left when an earlier last day would leave four", () =>
    visit({ chain: busy((w) => w.transfer("T", "stranger", TREASURY, E("zero")).tx((x) => x.transferEvent("T", "stranger", TREASURY, E("zero")))), route: disclose, wallet: as("treasury") }, async (v) => {
      await fill(v, AUDITOR);
      await v.sees("The same encrypted amount was paid more than once");
      expect(await v.text()).not.toContain("Fewer than 2 other payments are left in this period");
    }));
  it("does not say that the treasury can read an amount that the token never gave it", () =>
    visit({ chain: busy((w) => w.tx((x) => x.allow("T", "T", E("hidden")).transferEvent("T", "client", TREASURY, E("hidden")))), route: `#/a/${TREASURY}/payments`, wallet: as("treasury") }, async (v) => {
      await v.sees(/6 payments/, 15_000);
      expect(await v.text()).not.toContain("so it can read these amounts.");
    }));
});
