import { encodeErrorResult, encodeEventTopics, getAddress } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAID_ON } from "../../cli/core/choose.js";
import { DISCLOSURE_ABI } from "../../cli/lib/abi.js";
import type { Hex } from "../../cli/lib/rpc.js";
import { openBench, rejected, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { KEEP_EXPOSED } from "../../cli/core/fix.js";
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
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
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
      await v.sees("That check is code in this page");
    }));

  it.each([
    ["a former delegate", "helper", () => company({ later: (w) => w.tx((x) => x.delegate(TREASURY, HELPER, "T", 0n)) })],
    ["a stranger", "stranger", () => company()],
  ] as const)("%s can ask Zama's network anyway: the request goes to the relayer, and its own refusal is shown (P6-B3)", async (_who, name, make) => {
    const chain = make();
    chain.relayer = "refuses";
    await visit({ chain, route: payments, wallet: as(name) }, async (v) => {
      await v.sees("may read none of these 3 payments");
      await v.click("Read amount");
      await v.sees("Refused by the SDK's check of the access list", 15_000);
      expect([...v.hosts]).not.toContain("relayer.testnet.zama.org");
      await v.click("Ask Zama's network anyway");
      await v.sees("Refused by Zama's relayer", 20_000);
      await v.sees("This is the relayer's own answer");
      expect([...v.hosts]).toContain("relayer.testnet.zama.org");
      expect(v.wallet!.asked.filter((m) => m === "eth_signTypedData_v4").length).toBeLessThanOrEqual(1);
      expect(v.wallet!.asked).not.toContain("eth_sendTransaction");
      expect(await v.page.$("[data-testid=amount]")).toBeNull();
    });
  });
  it("asking anyway while the relayer is down is no refusal and shows no amount (P6-B3)", () =>
    visit({ chain: company(), route: payments, wallet: as("stranger") }, async (v) => {
      await v.sees("may read none of these 3 payments");
      await v.click("Read amount");
      await v.click("Ask Zama's network anyway");
      await v.sees("This is not a refusal", 30_000);
      expect(await v.text()).not.toContain("Refused by Zama's relayer");
      expect(await v.page.$("[data-testid=amount]")).toBeNull();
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
    await v.sees(/confirms (the 1 finding|all \d+ findings)/);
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
      // The relayer is down here. The page says what it could not check, and sends nothing by itself (P6-C1).
      await v.sees("We could not look at the amounts first", 40_000);
      expect(v.wallet!.asked).not.toContain("eth_sendTransaction");
      await v.click("Disclose without this check");
      await v.sees("The auditor can read the total now", 15_000);
      expect(v.wallet!.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(2);
      const link = await v.page.$eval(".notice .mono.wrap", (e) => e.textContent!);
      expect(link).toBe(`${bench.url}#/total/${SD}/1`);
      await v.click("See what the auditor sees");
      await v.sees("COMPLETE: the total holds all 4 payments", 12_000);
      await v.go(`#/a/${TREASURY}`);
      await v.sees(/1 total to 1 auditor/);
    }));

  describe("money that could be in two totals (ADR-019, C1-3)", () => {
    const total = (o: { holder?: Hex; auditor?: Hex; end?: "cancelled" | "open" } = {}) => {
      const chain = busy();
      chain.world.tx((w) => chain.disclose(w, o.holder ?? TREASURY, { auditor: o.auditor ?? AUDITOR, token: A("U"), direction: 1, from: 1, to: 2, label: "Q3", amounts: [E("x1"), E("x2")], closed: !o.end }));
      if (o.end === "cancelled") chain.totals.push([chain.world.block, 0, 109, chain.totals.at(-1)![3], SD, encodeEventTopics({ abi: DISCLOSURE_ABI, eventName: "Cancelled", args: { id: 1n, holder: o.holder ?? TREASURY, auditor: AUDITOR } } as never) as Hex[], "0x"]);
      chain.head = chain.world.block + 1;
      return chain;
    };
    const look = (chain: ReturnType<typeof busy>, then: (v: Visit, text: string) => Promise<void> | void) =>
      visit({ chain, route: disclose, wallet: as("treasury") }, async (v) => {
        await fill(v, AUDITOR);
        await v.sees("What the auditor gets");
        await v.sees("Disclose this total"); // information, not a refusal, and before any signature
        expect(v.wallet!.asked.filter((m) => /sign|sendTransaction/i.test(m))).toEqual([]);
        await then(v, await v.text());
      });
    it("says so after a finished total, of another token and direction too", () => look(total(), (_v, t) => expect(t).toContain(PAID_ON)));
    it.each([
      ["there is no earlier total", () => busy()],
      ["it was cancelled", () => total({ end: "cancelled" })],
      ["it was never finished", () => total({ end: "open" })],
      ["another auditor has it", () => total({ auditor: A("adviser") })],
      ["another holder gave it", () => total({ holder: A("client") })],
    ])("says nothing if %s", (_, chain) => look(chain(), (_v, t) => expect(t).not.toContain("already has a total from you")));
  });

  it("leaves out a payment that the auditor can read for good, and says so (P6-C1)", () =>
    visit({ chain: busy(), route: disclose, wallet: as("treasury") }, async (v) => {
      await fill(v, A("adviser")); // it can read p1
      await v.sees(/the sum of 3 payments received/);
      await v.sees("1 payment in this period is left out, because the auditor can read it already");
    }));
  it("refuses payments that the auditor may know, and offers the period since then (E3)", () =>
    visit({ chain: company({ later: (w) => w.tx((x) => x.delegate(TREASURY, HELPER, "T", 0n)).transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")).transfer("T", "shop", TREASURY, E("p6")) }), route: disclose, wallet: as("treasury") }, async (v) => {
      await fill(v, HELPER); // it was a delegate until p4 came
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
      await v.sees("We could not look at the amounts first", 40_000);
      await v.click("Disclose without this check");
      await v.sees("The disclosure contract would refuse this: one of the payments is public (AmountIsPublic)", 12_000);
      expect(v.wallet!.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(1); // the first part only
    });
  });

  const DEMO = KEEP_EXPOSED[0] as `0x${string}`;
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
      expect(t).toContain("Zama's SDK, which runs in this page, looks you up in the chain's access list first, and then refuses.");
      expect(t).not.toMatch(/the network refuses/i);
      expect(t).not.toContain("Do not rely");
      await v.click("Read amount");
      await v.sees("Refused by the SDK's check of the access list", 15_000);
    }));
  it("a payment that one provider hides gives no COMPLETE: the page names both and the transaction (P6-A2)", async () => {
    const chain = chainWith({ amounts: ["p1", "p2", "p5"] }); // the holder left out p4
    chain.hidden = { by: "publicnode", block: chain.world.events.find((e) => e.kind === "transfer" && e.amount === E("p4"))!.block };
    await visit({ chain, route: total }, async (v) => {
      await v.sees("NOT CONFIRMED: the providers disagree about this total, its payments or the auditor's permissions", 15_000);
      const t = await v.text();
      expect(t).toMatch(/thirdweb returned an event in block [\d,]+ that PublicNode did not return/);
      expect(t).not.toMatch(/COMPLETE/);
    });
  });
  it("nobody confirms the newest payments: no COMPLETE, and the last confirmed block is named (P6-A2)", async () => {
    const chain = chainWith({ amounts: ["p1", "p2", "p5"] });
    chain.hidden = { by: "publicnode", block: chain.world.events.find((e) => e.kind === "transfer" && e.amount === E("p4"))!.block };
    chain.failures.set("thirdweb", "busy").set("onfinality", "down").set("sentio", "down");
    await visit({ chain, route: total }, async (v) => {
      await v.sees("NOT CONFIRMED: we cannot say that this total is complete", 40_000);
      const t = await v.text();
      expect(t).toMatch(/two providers confirmed the payments only up to block [\d,]+\. After that one provider reported them/);
      expect(t).not.toMatch(/COMPLETE/);
      expect(await v.page.$(".notice.good")).toBeNull();
    });
  });
  const inU = (amounts: string[]) => {
    const chain = company({ later: (w) => w.transfer("U", "client", TREASURY, E("u1")).transfer("U", "shop", TREASURY, E("u2")) });
    if (amounts.length) chain.world.tx((x) => chain.disclose(x, TREASURY, { auditor: AUDITOR, token: A("U"), from: 1_001, to: chain.world.block - 1, label: "Q4", amounts: amounts.map(E) }));
    chain.head = chain.world.block + 2;
    return chain;
  };
  it("a token that only has a known name is never green: its address is in the verdict (P6-A3)", () =>
    visit({ chain: inU(["u1", "u2"]), route: total }, async (v) => {
      await v.sees("COMPLETE, but the token is not in Zama's list: the total holds all 2 payments", 15_000);
      const title = await v.page.$eval(".notice.warn .notice-title", (e) => e.textContent!);
      expect(title).toContain(`a token that calls itself "U" (${A("U")})`);
      expect(await v.page.$(".notice.good")).toBeNull();
      await v.sees("Anyone can make a token with any name");
    }));
  it("the list cannot be read: the name is not trusted either (P6-A3)", async () => {
    const chain = chainWith({ amounts: ["p1", "p2", "p4", "p5"] });
    for (const p of ["bnbchain", "sentio"] as const) chain.failures.set(p, "mute");
    await visit({ chain, route: total }, async (v) => {
      await v.sees(/COMPLETE, but we could not look up the token in Zama's list/, 40_000);
      expect(await v.page.$(".notice.good")).toBeNull();
    });
  });
  it("the holder's form warns about such a token before anything is sent (P6-A3)", () =>
    visit({ chain: inU([]), route: disclose, wallet: as("treasury") }, async (v) => {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/); // the payments in U are newer than the saved history
      await v.page.select("#token", A("U"));
      await fill(v, AUDITOR);
      await v.sees("This token is not in Zama's list");
      await v.sees("The auditor's page says the same next to the total");
    }));
  it("the form sends nothing while the providers disagree about the payments (P6-A2)", async () => {
    const chain = busy();
    chain.hidden = { by: "publicnode", block: chain.world.events.find((e) => e.kind === "transfer" && e.amount === E("p4"))!.block };
    await visit({ chain, route: disclose, wallet: as("treasury") }, async (v) => {
      await fill(v, AUDITOR);
      await v.sees("The providers disagree about your payments", 15_000);
      expect(await v.text()).not.toContain("Disclose this total");
    });
  });
  it("SHOWCASE says on every one of its screens that it is a demo, by a direct link too, and others do not (P6-A5)", async () => {
    const chain = company();
    chain.world.tx((x) => chain.disclose(x, DEMO, { auditor: AUDITOR, token: A("T"), from: 1_001, to: 1_002, label: "", amounts: [E("d1"), E("d2")] }));
    chain.head = chain.world.block + 2;
    for (const route of [`#/a/${DEMO}`, `#/a/${getAddress(DEMO)}/payments`, `#/a/${DEMO}/disclose`, `#/a/${DEMO}/data`, `#/a/${DEMO}/finding/x`, total])
      await visit({ chain, route }, async (v) => {
        await v.sees("This is a demo treasury. We planted every problem in it ourselves", 15_000);
        // It comes before the headline.
        expect(await v.page.evaluate(() => !!(document.querySelector("[data-testid=demo]")!.compareDocumentPosition(document.querySelector("h1")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
      });
    await visit({ chain: company(), route: payments }, async (v) => {
      await v.sees(/confirms (the 1 finding|all \d+ findings)/);
      expect(await v.page.$("[data-testid=demo]")).toBeNull();
    });
  });
  it("a missing payment is named (E4)", () =>
    visit({ chain: chainWith({ amounts: ["p1", "p2", "p5"] }), route: total }, async (v) => {
      await v.sees("NOT COMPLETE: 1 payment missing", 12_000);
      await v.sees("Missing: a payment from");
      expect(await v.text()).toContain("The contract gave access to the auditor and the holder.");
    }));
  it("a total that is not finished", () =>
    visit({ chain: chainWith({ amounts: ["p1", "p2"], closed: false }), route: total }, async (v) => {
      await v.sees("NOT FINISHED: there is no total yet", 12_000);
      expect(await v.text()).not.toContain("Read total");
    }));
  it("does not say that a total does not exist while the newest events cannot be read (E4)", () => {
    const chain = company();
    chain.failures.set("publicnode", "down").set("thirdweb", "busy").set("onfinality", "down");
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
