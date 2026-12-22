import { encodeErrorResult } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DISCLOSURE_ABI } from "../../cli/lib/abi.js";
import { openBench, rejected, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { SD } from "./chain.js";
import { A, AUDITOR, company, E, HELPER, person, TREASURY } from "./world.js";

// P5-E in real browsers. Real decryption needs Zama's network, so it is in the live flow; here are the refusals, the
// form, and the auditor's page.
describe("payments and totals", () => {
  let bench: Bench;
  beforeAll(async () => void (bench = await openBench()));
  afterAll(() => bench.close());
  const visit = async (o: Options, f: (v: Visit) => Promise<void>) => {
    const v = await bench.open(o);
    try {
      if (v.wallet) await v.click(/^Connect (Test Wallet|wallet)$/);
      await f(v);
      expect(v.problems).toEqual([]);
    } finally {
      await v.close();
    }
  };
  const as = (name: "treasury" | "helper" | "auditor" | "stranger", o = {}) => wallet(person(name).address, { signer: person(name), ...o });
  const payments = `#/a/${TREASURY}/payments`;
  /** four received payments, so that a total is possible: blocks 1001, 1004, 1009, 1010 */
  const busy = (o: Parameters<typeof company>[0] = {}) => company({ ...o, later: (w, c) => (w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")), o.later?.(w, c)) });

  it("lists every payment with date, side, other account and token, and no amount (E1)", () =>
    visit({ chain: company(), route: payments }, async (v) => {
      await v.sees("the chain agrees");
      await v.sees("2027-01-15");
      const t = await v.text();
      expect(t).toMatch(/3 payments/);
      expect(t.match(/Received from/g)).toHaveLength(2);
      expect(t.match(/Sent to/g)).toHaveLength(1);
      expect(t.match(/encrypted/g)!.length).toBeGreaterThanOrEqual(3);
      expect(t).not.toContain("Read amount");
      expect(t).toContain("Connect a wallet to read");
    }));

  it("a former delegate is refused by the SDK's check, and the page says who refused (E2)", () =>
    visit({ chain: company({ later: (w) => w.tx((x) => x.delegate(TREASURY, HELPER, "T", 0n)) }), route: payments, wallet: as("helper") }, async (v) => {
      await v.sees("may read none of these 3 payments");
      await v.click("Read amount");
      await v.sees("Refused by the SDK's check of the access list", 15_000);
      expect(await v.text()).toContain("no active permission from the holder for your wallet");
      expect(await v.page.$("[data-testid=amount]")).toBeNull();
      expect([...v.hosts]).not.toContain("relayer.testnet.zama.org"); // the request never left the page
    }));

  it("the relayer refuses: said as such, and nothing is kept in the browser (E2)", async () => {
    const chain = company();
    chain.relayer = "refuses";
    await visit({ chain, route: payments, wallet: as("helper") }, async (v) => {
      await v.sees("may read 3 of these 3 payments");
      await v.click("Read amount");
      await v.sees("Refused by Zama's relayer", 20_000);
      expect(v.wallet!.asked).toContain("eth_signTypedData_v4");
      expect(v.wallet!.asked).not.toContain("eth_sendTransaction");
      const kept = await v.page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
      expect(kept).not.toMatch(/decrypt|permit|private/i);
    });
  });
  it("a busy relayer is not called a refusal", async () => {
    const chain = company();
    chain.relayer = "busy";
    await visit({ chain, route: payments, speed: 40, wallet: as("helper") }, async (v) => {
      await v.sees("may read 3 of these 3 payments");
      await v.click("Read amount");
      await v.sees(/not a refusal|Try again in a moment/, 30_000);
      expect(await v.text()).not.toMatch(/Refused by/);
    });
  });
  it("rejecting the signature reads nothing", () =>
    visit({ chain: company(), route: payments, wallet: as("treasury", { answer: (m: string) => (m === "eth_signTypedData_v4" ? rejected() : undefined) }) }, async (v) => {
      await v.sees("Your wallet is this treasury");
      await v.click("Read amount");
      await v.sees("You rejected the signature in your wallet", 15_000);
    }));

  const fill = async (v: Visit, auditor: string, label = "Q4 income") => {
    await v.page.waitForSelector("#auditor");
    await v.sees("the chain agrees");
    await v.page.type("#auditor", auditor);
    await v.page.type("#label", label);
    await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
    await v.click("Check this period");
  };
  const disclose = `#/a/${TREASURY}/disclose`;
  it("discloses a total with two confirmations, and gives a link that holds public data only (E3)", () =>
    visit({ chain: busy(), route: disclose, wallet: as("treasury") }, async (v) => {
      await fill(v, AUDITOR);
      await v.sees("What the auditor gets");
      const t = await v.text();
      expect(t).toMatch(/the sum of 4 payments received/);
      expect(t).toContain("The label is public.");
      await v.click("Disclose this total");
      await v.sees("The auditor can read the total now", 15_000);
      expect(v.wallet!.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(2);
      const link = await v.page.$eval(".notice .mono.wrap", (e) => e.textContent!);
      expect(link).toBe(`${bench.url}#/total/${SD}/1`);
      await v.click("See what the auditor sees");
      await v.sees("COMPLETE: the total holds all 4 payments", 12_000);
      await v.go(`#/a/${TREASURY}`);
      await v.sees(/1 total to 1 auditor/);
    }));

  it("refuses payments that the auditor may know, and offers the period since then (E3)", () =>
    visit({ chain: busy(), route: disclose, wallet: as("treasury") }, async (v) => {
      await fill(v, A("adviser")); // it can read p1
      await v.sees("This total would give too much away");
      expect(await v.text()).toMatch(/subtract them from the total/);
      expect(await v.text()).not.toContain("Disclose this total");
      await v.click("Use the period since then");
      await v.sees(/the sum of 3 payments received/);
      await v.sees("Disclose this total");
    }));
  it("refuses a current delegate, and points to the overview (E3)", () =>
    visit({ chain: busy(), route: disclose }, async (v) => {
      await fill(v, HELPER);
      await v.sees("End that permission first");
      await v.sees("Go to the overview to end it");
    }));
  it("a bad address, and what the contract would refuse, are said before anything is sent (E3)", async () => {
    const chain = busy();
    chain.refuses = encodeErrorResult({ abi: DISCLOSURE_ABI, errorName: "AmountIsPublic", args: [E("p1")] });
    await visit({ chain, route: disclose, wallet: as("treasury") }, async (v) => {
      await fill(v, "0x12");
      await v.sees("This is not an address");
      await v.page.$eval("#auditor", (e) => ((e as HTMLInputElement).value = "", e.dispatchEvent(new Event("input", { bubbles: true }))));
      await v.page.type("#auditor", AUDITOR);
      await v.click("Check this period");
      await v.click("Disclose this total");
      await v.sees("The disclosure contract would refuse this: one of the payments is public (AmountIsPublic)", 12_000);
      expect(v.wallet!.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(1); // the first part only
    });
  });

  const total = `#/total/${SD}/1`;
  const chainWith = (o: { amounts: string[]; closed?: boolean }) => {
    const chain = busy();
    chain.head = chain.world.block + 1;
    chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_010, label: "Q4 income", amounts: o.amounts.map(E), closed: o.closed }));
    chain.head = chain.world.block + 2;
    return chain;
  };
  it("the auditor's page: complete, with its limit, and a single payment is refused (E4)", () =>
    visit({ chain: chainWith({ amounts: ["p1", "p2", "p4", "p5"] }), route: total, wallet: as("auditor") }, async (v) => {
      await v.sees("COMPLETE: the total holds all 4 payments", 12_000);
      const t = await v.text();
      expect(t).toContain("This cannot show whether the holder has other wallets.");
      expect(t).toContain("You are the auditor.");
      expect(t).not.toContain("Do not rely");
      await v.click("Read amount");
      await v.sees("Refused by the SDK's check of the access list", 15_000);
    }));
  it("a missing payment is named (E4)", () =>
    visit({ chain: chainWith({ amounts: ["p1", "p2", "p5"] }), route: total }, async (v) => {
      await v.sees("NOT COMPLETE: 1 payment missing", 12_000);
      await v.sees("Missing: a payment from");
      expect(await v.text()).toContain("Only the auditor and the holder can read it");
    }));
  it("a total that is not finished", () =>
    visit({ chain: chainWith({ amounts: ["p1", "p2"], closed: false }), route: total }, async (v) => {
      await v.sees("NOT FINISHED: there is no total yet", 12_000);
      expect(await v.text()).not.toContain("Read total");
    }));
  it("does not say that a total does not exist while the newest events cannot be read (E4)", () => {
    const chain = company();
    chain.failures.set("publicnode", "down").set("thirdweb", "busy");
    return visit({ chain, route: `#/total/${SD}/99` }, async (v) => {
      await v.sees("We cannot find this total right now", 40_000);
      expect(await v.text()).toContain("The newest events are missing");
      expect(await v.text()).not.toContain("There is no such total");
    });
  });
  it("a link to another contract is not trusted, and an unknown number is said (E4)", () =>
    visit({ chain: company(), route: `#/total/${A("fake")}/1` }, async (v) => {
      await v.sees("Do not trust this link");
      await v.go(`#/total/${SD}/99`);
      await v.sees("There is no such total");
    }));
});
