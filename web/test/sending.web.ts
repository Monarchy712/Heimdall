import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MockChain } from "./chain.js";
import { SD } from "./chain.js";
import { openBench, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { A, AUDITOR, company, E, FOREVER, NEVER, NOW, person, TREASURY } from "./world.js";
import type { World } from "../../cli/test/world.js";

const checked = /confirms (the 1 finding|all \d+ findings)/;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const overview = `#/a/${TREASURY}`;
const busy = () => company({ later: (w) => void w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });

describe("sending", () => {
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
  const set = (v: Visit, id: string, value: string) => v.page.$eval(id, (e, x) => (((e as HTMLInputElement).value = x as string), e.dispatchEvent(new Event("input", { bubbles: true }))), value);
  const ready = async (v: Visit) => {
    await v.sees(checked);
    await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
  };
  /** The amounts can be read: every pending wait of the page for a decryption that fails gets numbers instead, once `gate` is open. */
  const readable = (v: Visit) =>
    v.page.evaluateOnNewDocument(() => {
      const race = Promise.race.bind(Promise);
      let n = 0n;
      const values = new Proxy({}, { get: (_t, k) => (typeof k === "string" && /^0x[0-9a-f]{64}$/.test(k) ? 1_000_000n + n++ : undefined) });
      (window as any).__gate = new Promise((ok) => ((window as any).__open = ok));
      Promise.race = ((l: Promise<unknown>[]) => (Array.isArray(l) && l.length === 2 && String(new Error().stack).includes("index-") ? race(l).then((x) => x, async () => (await (window as any).__gate, values)) : race(l))) as typeof Promise.race;
    });

  it("B1 an auditor's address that was changed while the check ran is not the one in the preview", async () => {
    const chain = busy();
    const real = chain.rpc.bind(chain);
    let gate = Promise.resolve();
    chain.rpc = async (...a) => (await gate, real(...a));
    await visit({ chain, route: `${overview}/disclose`, wallet: wallet(TREASURY) }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await ready(v);
      await set(v, "#auditor", A("wrong one"));
      let go = () => {};
      gate = new Promise<void>((ok) => (go = ok));
      await v.click("Check this period");
      await v.sees("Checking…");
      await set(v, "#auditor", AUDITOR); // the holder sees the mistake and corrects it
      go();
      await pause(2_500);
      const shown = await v.page.$eval(".preview", (e) => (e as HTMLElement).innerText.toLowerCase()).catch(() => "");
      const form = await v.page.$eval("#auditor", (e) => (e as HTMLInputElement).value);
      expect(form).toBe(AUDITOR);
      expect({ wrong: shown.includes(A("wrong one")), button: shown.includes("disclose this total") }).toEqual({ wrong: false, button: false });
    });
  });

  it("the end of a check of the findings does not end a preview: no new event was read", async () => {
    const chain = busy();
    const real = chain.rpc.bind(chain);
    let gate = Promise.resolve();
    chain.rpc = async (...x) => (x[1] === "eth_call" && (await gate), real(...x));
    await visit({ chain, route: `${overview}/disclose`, wallet: wallet(TREASURY) }, async (v) => {
      await ready(v);
      let go = () => {};
      gate = new Promise<void>((ok) => (go = ok));
      await v.click("Check again");
      await pause(1_500);
      await set(v, "#auditor", AUDITOR);
      await v.click("Check this period");
      await v.sees("What the auditor gets");
      go();
      await pause(2_500);
      const text = await v.text();
      expect(text).toContain("What the auditor gets");
      expect(text).not.toContain("newer events since your last check");
    });
  });

  it("after a finished total, a check of the payments sent in the same days shows its result", async () => {
    await visit({ chain: busy(), route: `${overview}/disclose`, wallet: wallet(TREASURY) }, async (v) => {
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await ready(v);
      await set(v, "#auditor", AUDITOR);
      await v.click("Check this period");
      await v.sees("What the auditor gets");
      await v.click("Disclose this total");
      await v.sees("We could not look at the amounts first", 40_000);
      await v.click("Disclose without this check");
      await v.sees("The auditor can read the total now", 15_000);
      await v.page.$$eval("input[name=direction]", (all) => (all[1] as HTMLInputElement).click());
      await v.click("Check this period");
      await v.sees(/This total would give too much away, or be wrong|payments sent/, 15_000);
    });
  });

  it("B2 a form that was changed while the wallet read the amounts sends nothing", async () => {
    const chain = busy();
    const sent: string[] = [];
    const w = wallet(person("treasury").address, { signer: person("treasury"), answer: (m, p) => void (m === "eth_sendTransaction" && sent.push(`${p[0].to} ${p[0].data.includes(A("wrong one").slice(2)) ? "for the wrong auditor" : ""}`)) });
    await visit({ chain, route: "", wallet: w }, async (v) => {
      await readable(v);
      await v.page.reload();
      await v.go(`${overview}/disclose`);
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await ready(v);
      await set(v, "#auditor", A("wrong one"));
      await v.click("Check this period");
      await v.click("Disclose this total");
      await v.sees("Your wallet looks at the amounts first");
      await pause(500);
      await set(v, "#auditor", AUDITOR); // the preview is gone, and with it the button
      expect(await v.page.$(".preview")).toBeNull();
      await v.page.evaluate(() => (window as any).__open());
      await pause(12_000);
      expect(sent.join(", ")).toBe("");
    });
  });

  const receipts = (chain: MockChain, change: (r: any) => any) => {
    const real = chain.rpc.bind(chain);
    chain.rpc = async (name, method, p) => {
      const r = await real(name, method, p);
      return name === "publicnode" && method === "eth_getTransactionReceipt" && r ? change(r) : r;
    };
  };
  it.each([
    ["B3 one provider's false time for the block of a fix does not make another permission look over", true],
    ["B3c control: with the right time the other permission stays", false],
  ])("%s", async (_n, lies) => {
    const chain = company({ later: (w) => void w.tx((x) => x.operator("T", TREASURY, "contractor", NOW + 30 * 86_400)) }); // for one more month
    const real = chain.rpc.bind(chain);
    let from = Infinity;
    chain.rpc = async (name, method, p) => {
      const r = (await real(name, method, p)) as any;
      if (method === "eth_sendTransaction") return r;
      return lies && name === "publicnode" && method === "eth_getBlockByNumber" && /^0x/.test(p[0]) && Number(p[0]) === from ? { ...r, timestamp: `0x${(Number(r.timestamp) + 31_536_000).toString(16)}` } : r; // a year too late
    };
    await visit({ chain, route: overview, wallet: wallet(TREASURY, { answer: (m) => void (m === "eth_sendTransaction" && (from = chain.head + 2)) }) }, async (v) => {
      await v.sees("3 permissions you can end now");
      await v.sees(checked);
      const bot = await v.page.$$eval("a.end", (l, who) => l.find((a) => a.getAttribute("aria-label")!.toLowerCase().includes(who as string))!.getAttribute("href")!, A("bot"));
      await v.go(bot);
      await v.click("Connect Test Wallet");
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await v.click("Back to the overview");
      await v.sees(/permissions? you can end now|Nothing left/);
      await pause(4_000);
      const t = await v.text();
      const status = /Up to block .*/.exec(t)?.[0];
      console.log(status);
      expect({ headline: /\d permissions? you can end now|Nothing left for you to end/.exec(t)?.[0], listed: (await v.page.content()).toLowerCase().includes(A("contractor")) }).toEqual({ headline: "2 permissions you can end now", listed: true });
    });
  });

  it.each([
    ["B4 one provider's receipt cannot push a confirmed event out of the history", true],
    ["B4c control: with an honest receipt the delegate stays", false],
  ])("%s", async (_n, lies) => {
    // the delegation is the second transaction of its block
    const chain = company({ later: (w) => void (w.events.find((e) => e.kind === "delegate")!.tx = 1) });
    const saved = chain.world.events.find((e) => e.kind === "delegate")!;
    if (lies) receipts(chain, (r) => ({ ...r, logs: [...r.logs, { ...r.logs[0], blockNumber: `0x${saved.block.toString(16)}`, transactionIndex: "0x0", logIndex: `0x${saved.log.toString(16)}` }] }));
    await visit({ chain, route: overview, wallet: wallet(TREASURY) }, async (v) => {
      await v.sees("2 permissions you can end now");
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.click("Connect Test Wallet");
      await v.click("End this permission");
      await v.sees("Ended, confirmed by");
      await v.click("Back to the overview");
      await pause(4_000);
      const t = await v.text();
      expect(/\d permissions? you can end now|Nothing (left )?for you to end/.exec(t)?.[0]).toBe("1 permission you can end now"); // the delegate is still there
    });
  });

  it("B5 'Nothing was sent' is not said when the wallet sent it and then failed", async () => {
    const chain = company();
    const answer = (m: string, p: any[]) => {
      if (m !== "eth_sendTransaction") return undefined;
      chain.send(p[0].from, p[0].to, p[0].data); // it reached the network, and then the wallet's own node answered with an error
      throw Object.assign(new Error("Internal JSON-RPC error: already known"), { code: -32603 });
    };
    await visit({ chain, route: overview, wallet: wallet(TREASURY, { answer }) }, async (v) => {
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.click("Connect Test Wallet");
      await v.click("End this permission");
      await v.sees("already known");
      expect(chain.world.events.at(-1)).toMatchObject({ kind: "operator", until: 0 }); // the permission is over on the chain
      expect(await v.text()).not.toContain("Nothing was sent");
    });
  });

  it("B8 a delegation can be ended on a page that was open for 80 minutes", async () => {
    const chain = company();
    const real = chain.rpc.bind(chain);
    // what these providers really answer (24 Dec 2026): PublicNode "query exceeds max block range 10000", BNB Chain "limit exceeded"
    chain.rpc = async (name, method, p) => {
      if (method === "eth_getLogs") {
        const span = Number(p[0].toBlock) - Number(p[0].fromBlock);
        if (name === "publicnode" && span >= 10_000) throw new Error("query exceeds max block range 10000");
        if (name === "bnbchain") throw new Error("limit exceeded");
        if (name === "sentio" && span >= 100) throw new Error("Too Many Requests");
      }
      return real(name, method, p);
    };
    await visit({ chain, route: overview, wallet: wallet(TREASURY) }, async (v) => {
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your delegate/);
      await v.click("Connect Test Wallet");
      await v.sees("End this permission");
      chain.head += 10_700; // 80 minutes of blocks
      chain.world.block = chain.head;
      await v.page.evaluate((ms: number) => {
        const d = Date.now.bind(Date);
        Date.now = () => d() + ms;
      }, 10_700_000);
      await v.click("End this permission");
      await v.sees(/Ended, confirmed by|Nothing was sent/, 12_000);
      expect(await v.text()).toContain("Ended, confirmed by");
    });
  });

  it("B16 a wallet that answers without a transaction hash does not leave the page stuck", () =>
    visit({ chain: company(), route: overview, wallet: wallet(TREASURY, { answer: (m) => (m === "eth_sendTransaction" ? null : undefined) }) }, async (v) => {
      await v.sees(checked);
      await v.click(/Review and end: 0x.*as your operator/);
      await v.click("Connect Test Wallet");
      await v.click("End this permission");
      await pause(3_000);
      expect(v.problems).toEqual([]);
      expect(await v.text()).not.toContain("Your wallet shows the request now");
    }));
});
void SD;
void FOREVER;
export type { World };
