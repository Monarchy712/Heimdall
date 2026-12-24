import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openBench, wallet, type Bench, type Options, type Visit } from "./bench.js";
import { SD } from "./chain.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { A, AUDITOR, company, E, person, TREASURY } from "./world.js";

const checked = /confirms (the 1 finding|all \d+ findings)/;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const overview = `#/a/${TREASURY}`;
const busy = () => company({ later: (w) => void w.transfer("T", "client", TREASURY, E("p4")).transfer("T", "shop", TREASURY, E("p5")) });
const as = (name: string, o = {}) => wallet(person(name).address, { signer: person(name), ...o });

describe("amounts, requests and the word 'ended'", () => {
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

  const open = async (v: Visit) => {
    await v.click(/^Connect (Test Wallet|wallet)$/);
    await v.sees(checked);
    await v.click(/^Review and end/);
  };

  it("D1 amounts that were read for a total are in no request, console line, storage, link or wallet call", async () => {
    const chain = busy();
    chain.relayer = "refuses";
    const seen: string[] = [];
    const given: string[] = [];
    const w = as("treasury", { answer: (m: string, p: any[]) => void given.push(`${m} ${JSON.stringify(p)}`) });
    await visit({ chain, route: `${overview}/payments`, wallet: w }, async (v) => {
      // Firefox's automation throws when it is asked for what was posted. `v.posts` has that in both browsers.
      v.page.on("request", (r) => seen.push(`request ${r.url()} ${process.env.BROWSER === "chrome" ? (r.postData() ?? "") : ""}`));
      v.page.on("console", (m) => seen.push(`console ${m.text()}`));
      await v.page.evaluateOnNewDocument(() => {
        const set = Map.prototype.set;
        const nth = new Map<string, bigint>();
        const put = set.bind(nth);
        // the same for the amounts that are read together before a total: where the relayer refuses, numbers appear
        const race = Promise.race;
        Promise.race = function (this: PromiseConstructor, xs: any) {
          const p = race.call(Promise, xs) as Promise<unknown>;
          return !location.hash.endsWith("/disclose") ? p : p.catch(() => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : ((window as any).__used = true, 73_918_465n + BigInt(String(k).slice(0, 10)) * 1_000_000_000n)) }));
        } as never;
        Map.prototype.set = function (k: unknown, x: any) {
          if (typeof k !== "string" || !/^0x[0-9a-f]{40}\|0x[0-9a-f]{64}/.test(k) || x?.state !== "not read") return set.call(this, k, x);
          if (!nth.has(k)) put(k, 73_918_465n + BigInt(nth.size) * 1_000_000_000n);
          return set.call(this, k, { state: "read", value: nth.get(k), ms: 1 });
        };
      });
      await v.page.reload();
      await v.click(/^Connect (Test Wallet|wallet)$/);
      await v.sees("Your wallet is this treasury");
      await v.sees(checked);
      await v.click("Read amount");
      await v.sees("73.91", 15_000); // the reading works, so the check below is not empty
      await v.go(`${overview}/disclose`);
      await v.sees(checked);
      await v.page.type("#auditor", AUDITOR);
      await v.page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("#from")?.value, { polling: 100 });
      await v.click("Check this period");
      await v.sees("What the auditor gets");
      await v.click("Disclose this total");
      await v.sees(/The auditor can read the total now|We could not look|was refused|Nothing was (sent|disclosed)/, 45_000).catch(async (e) => { throw new Error((await v.text()).slice(900, 2600)); });
      const said = /[^\n]*(can read the total now|We could not look|was refused|Nothing was (sent|disclosed))[^\n]*/.exec(await v.text())?.[0];
      expect(said).toMatch(/can read the total now/);
      await pause(500);
      const kept = await v.page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.title, history.state, "databases" in indexedDB ? await indexedDB.databases() : [], await caches.keys()]));
      const amount = /3918465|73\.91/;
      const hex = Array.from({ length: 6 }, (_, i) => (73_918_465n + BigInt(i) * 1_000_000_000n).toString(16));
      const bad = [...seen, ...v.posts, ...given, `kept ${kept}`].filter((x) => amount.test(x) || hex.some((h) => x.toLowerCase().includes(h.padStart(16, "0"))));
      expect(bad.map((x) => x.slice(0, 300))).toEqual([]);
      expect(v.posts.length).toBeGreaterThan(20);
      expect(seen.length).toBeGreaterThan(5);
      expect(await v.page.evaluate(() => (window as any).__used)).toBe(true);
      // every request to send names the right account, chain, contract and no money
      const sends = given.filter((x) => x.startsWith("eth_sendTransaction")).map((x) => JSON.parse(x.slice(20))[0]);
      expect(sends.map((s) => [s.from, s.to, s.chainId, s.value ?? "0x0"].join(" ").toLowerCase())).toEqual([CHAIN.acl, SD].map((to) => [TREASURY, to, "0x61", "0x0"].join(" ").toLowerCase()));
      console.log("hosts", [...v.hosts].join(" "), "problems", v.problems.length);
      expect(v.problems).toEqual([]);
    });
  }, 100_000);

  it("D2 the wallet goes to another chain without a word while the checks run: nothing is sent", async () => {
    let n = 0;
    let on = false; // the first answer after the click is 97, every later one 56
    const w = wallet(TREASURY, { answer: (m) => (on && m === "eth_chainId" && ++n > 1 ? "0x38" : undefined) });
    await visit({ chain: company(), route: overview, wallet: w }, async (v) => {
      await open(v);
      await v.sees("End this permission");
      on = true;
      await v.click("End this permission");
      await v.sees(/another network|wallet changed/);
      await pause(1_500);
      expect(w.asked).not.toContain("eth_sendTransaction");
      expect(n).toBeGreaterThan(1);
    });
  });

  it("D3 a wallet that names another successful transaction does not make the page say 'Ended'", async () => {
    const chain = company();
    const other = `0x${"ab".repeat(32)}` as const;
    const w = wallet(TREASURY, { answer: (m) => (m === "eth_sendTransaction" ? (chain.txs.set(other, { ok: true, block: chain.world.block, from: TREASURY, to: A("T") }), other) : undefined) });
    await visit({ chain, route: overview, wallet: w }, async (v) => {
      await open(v);
      await v.click("End this permission");
      await pause(9_000);
      const t = await v.text();
      console.log("D3 says:", /[^\n]*(still|not confirmed|confirmed by|Ended)[^\n]*/i.exec(t)?.[0]);
      expect(t).not.toMatch(/Ended, confirmed by/);
      expect(w.asked).toContain("eth_sendTransaction");
    });
  });

  it("D4 the transaction worked but did not end the permission (the token ignores it): not 'Ended'", async () => {
    const chain = company();
    (chain as unknown as { emit: () => void }).emit = () => {}; // the token emits nothing and changes nothing
    await visit({ chain, route: overview, wallet: wallet(TREASURY) }, async (v) => {
      await open(v);
      await v.click("End this permission");
      await pause(9_000);
      const t = await v.text();
      console.log("D4 says:", /[^\n]*(still|not confirmed|confirmed by|Ended)[^\n]*/i.exec(t)?.[0]);
      expect(t).not.toMatch(/Ended, confirmed by/);
    });
  });
});
