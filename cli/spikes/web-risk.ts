/**
 * P4-D, in a real browser engine: the built static page, under a subpath, with no special headers.
 *   npx tsx cli/spikes/web-risk.ts page | revoke | encrypt | rpcs | fresh <rpc> <hours> <window> <lanes>        evidence: reports/p4-web.json
 * The page never sees a key. Its wallet is a stub: signing happens here, in the test runner, for the account that the
 * runner has selected, as a person would do in a wallet extension.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "vite";
import { basis, scan } from "../commands/scan.js";
import { readSeed } from "../commands/seed.js";
import { eventsSince } from "../commands/tape.js";
import { toEvent, type Ev } from "../core/events.js";
import { reduce } from "../core/reducer.js";
import type { Basis } from "../core/report.js";
import { delegationsOf, holderFile, indexHistory, mergeLogs } from "../core/slice.js";
import { hashLogs, readTape, type Meta } from "../core/tape.js";
import { checkBuild } from "../lib/build-check.js";
import { CHAIN } from "../lib/chains.js";
import { loadDotEnv, redact } from "../lib/env.js";
import { writeJson } from "../lib/files.js";
import { readLabels } from "../lib/labels.js";
import * as live from "../lib/live.js";
import { errorMessage } from "../lib/log.js";
import { PUBLIC_RPCS, type PublicRpc } from "../lib/public-rpcs.js";
import type { Hex } from "../lib/rpc.js";
import { sources } from "../lib/sources.js";
import type { SlimLog } from "../lib/windows.js";
import { openChrome, servePages, type Page } from "./chrome.js";

const [OUT, DIR, BASE] = ["reports/p4-web.json", resolve("dist/risk"), "/heimdall/"];
const HOLDER = "RECORDING_1";
loadDotEnv();
const load = (): Record<string, any> => (existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {});
const save = (step: string, v: Record<string, unknown>) => {
  writeJson(OUT, { ...load(), [step]: v });
  console.log(redact(JSON.stringify({ [step]: v }, null, 1)).slice(0, 9_000));
};
const put = (name: string, v: unknown) => writeFileSync(join(DIR, name), JSON.stringify(v));

/** Build, then refuse to go on if the files hold a key or a private RPC URL. */
async function site() {
  await build({ configFile: "web/vite.config.ts", logLevel: "error" });
  const c = checkBuild(DIR, process.env, Object.keys(readLabels()));
  if (c.leaks.length) throw new Error(`the build holds secrets: ${JSON.stringify(c.leaks)}`);
  return c;
}

/** What the page downloaded, by where it came from. */
function meter(page: Page) {
  const urls = new Map<string, { url: string; cors: string | null; status: number }>();
  const by = new Map<string, { requests: number; bytes: number }>();
  page.on("Network.responseReceived", (p, s) => urls.set(`${s}|${p.requestId}`, { url: p.response.url, status: p.response.status, cors: Object.entries(p.response.headers).find(([k]) => k.toLowerCase() === "access-control-allow-origin")?.[1] as string ?? null }));
  page.on("Network.loadingFinished", (p, s) => {
    const u = urls.get(`${s}|${p.requestId}`);
    if (!u || !/^http/.test(u.url)) return;
    const host = new URL(u.url).host.replace(/^localhost:\d+$/, "the static site");
    const x = by.get(host) ?? { requests: 0, bytes: 0 };
    by.set(host, { requests: x.requests + 1, bytes: x.bytes + p.encodedDataLength });
  });
  return { snapshot: () => Object.fromEntries([...by].map(([k, v]) => [k, { ...v }])), cors: () => Object.fromEntries([...urls.values()].filter((u) => /^https/.test(u.url)).map((u) => [new URL(u.url).host, u.cors])) };
}

async function withPage<T>(f: (p: { page: Page; use: (wallet: string) => Promise<void>; run: (step: string, ms?: number) => Promise<any>; net: ReturnType<typeof meter>; readyMs: number; asked: string[] }) => Promise<T>): Promise<T> {
  const [server, page] = [await servePages(DIR, BASE), await openChrome()];
  try {
    const net = meter(page);
    let active = HOLDER;
    const asked: string[] = [];
    page.on("Runtime.bindingCalled", async (p) => {
      const { id, method, params } = JSON.parse(p.payload) as { id: number; method: string; params: any[] };
      asked.push(method);
      const answer = async () => {
        switch (method) {
          case "eth_requestAccounts":
          case "eth_accounts":
            return [live.addressOf(active)];
          case "eth_chainId":
            return `0x${CHAIN.id.toString(16)}`;
          case "eth_signTypedData_v4":
            return live.account(active).signTypedData(JSON.parse(params[1]));
          case "eth_sendTransaction": // broadcast refuses any chain but 97, and SHOWCASE
            return live.broadcast(active, params[0].to, params[0].data);
          default:
            throw new Error(`the test wallet does not support ${method}`);
        }
      };
      const [ok, v] = await answer().then((x) => [true, x], (e) => [false, redact(errorMessage(e))]);
      await page.evaluate(`__walletReply(${id}, ${ok}, ${JSON.stringify(v)})`).catch(() => {});
    });
    await page.send("Runtime.addBinding", { name: "__wallet" });
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => { let n = 0; const w = new Map(); window.__walletReply = (id, ok, v) => { const p = w.get(id); w.delete(id); ok ? p[0](v) : p[1](Object.assign(new Error(v), { code: 4200 })); };
        window.ethereum = { on() {}, removeListener() {}, request: ({ method, params }) => new Promise((ok, no) => { w.set(++n, [ok, no]); window.__wallet(JSON.stringify({ id: n, method, params })); }) }; })()`,
    });
    const started = Date.now();
    await page.send("Page.navigate", { url: server.url });
    await page.until(`document.body?.dataset.ready === "yes"`, 20_000);
    const readyMs = Date.now() - started;
    const run = async (step: string, ms = 60_000) => {
      const q = `[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(step)})`;
      await page.evaluate(`${q}.id = "next", delete ${q}.dataset.state`);
      await page.click("#next");
      await page.until(`document.querySelector("#next").dataset.state === "done"`, ms);
      const r = JSON.parse(await page.evaluate<string>(`document.querySelector("#next").dataset.result`));
      await page.evaluate(`document.querySelector("#next").removeAttribute("id")`);
      return r;
    };
    return await f({ page, use: async (w) => void (active = w), run, net, readyMs, asked });
  } finally {
    await page.close();
    server.close();
  }
}

/** The holder's file as the web app would get it: from the saved history, or up to now. */
function fileFor(address: string, logs: SlimLog[], meta: Meta, asOf: Basis) {
  const events: Ev[] = logs.map(toEvent);
  const x = indexHistory(reduce(events, asOf.block), logs, events, meta);
  const f = holderFile(x, address, asOf, readLabels());
  return { ...f, logs: mergeLogs(f.logs, delegationsOf(x)) };
}
const sizes = (dir: string) => {
  const all = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => join(x.parentPath, x.name));
  return { files: all.length, bytes: all.reduce((n, x) => n + statSync(x).size, 0), gzipped: all.reduce((n, x) => n + gzipSync(readFileSync(x)).length, 0) };
};

const steps: Record<string, () => Promise<void>> = {
  /** D1, D3, D5: the page loads, says what the browser allows, and gives the same report as the command line. */
  async page() {
    const [secrets, tape] = [await site(), readTape()];
    const built = sizes(DIR);
    const address = readSeed().SHOWCASE!.address;
    put("holder.json", fileFor(address, tape.logs, tape.meta, basis(tape)));
    const cli = scan(address, tape);
    const r = await withPage(async ({ page, run, net, readyMs }) => ({ chrome: page.version, readyMs, firstLoad: net.snapshot(), environment: await run("environment"), scan: await run("scan") }));
    save("page", { ...r, built, secretCheck: secrets, holderFile: { address, bytes: statSync(join(DIR, "holder.json")).size, gzipped: gzipSync(readFileSync(join(DIR, "holder.json"))).length }, cliHash: cli.hashes.report, sameHash: r.scan.hash === cli.hashes.report, pass: r.scan.hash === cli.hashes.report && r.environment.crossOriginIsolated === false && !secrets.leaks.length });
  },

  /** D2: decrypt as the holder, let a delegate read, revoke with the plan's own call, and see the delegate refused. */
  async revoke() {
    await site();
    const T = readSeed()[HOLDER]!;
    const nd = T.notDecrypted as { handle: Hex; amount: string }[];
    const [a, b, c] = [nd[2]!, nd[3]!, nd[5]!]; // nobody had decrypted these three
    const delegate = live.addressOf("DELEGATE");
    const given = await live.aclCalls(HOLDER, [{ functionName: "delegateForUserDecryption", args: [delegate, CHAIN.cUSDCMock, 2n ** 64n - 1n] }]);
    while ((await live.pub().getBlock({ blockTag: "finalized" })).number < given.blockNumber) await live.sleep(500);
    const tape = readTape();
    const more = await eventsSince(tape, sources().find((s) => s.openLogs)!);
    const logs = [...tape.logs, ...more.logs];
    put("holder.json", fileFor(T.address, logs, more.meta, { ...basis(tape), block: more.block, blockHash: more.hash, timestamp: more.timestamp, tapeSha256: hashLogs(logs), metaSha256: createHash("sha256").update(JSON.stringify(more.meta)).digest("hex"), events: logs.length }));
    put("case.json", { holder: T.address, delegate, token: CHAIN.cUSDCMock, holderReads: a.handle, delegateReadsBefore: b.handle, delegateRefusedAfter: c.handle });
    const r = await withPage(async ({ page, use, run, net, asked }) => {
      const holder = await run("holder decrypts");
      const afterFirst = net.snapshot();
      await use("DELEGATE");
      const before = await run("delegate decrypts");
      await use(HOLDER);
      const revoked = await run("holder revokes");
      await use("DELEGATE");
      const after = await run("delegate decrypts again");
      return { chrome: page.version, environment: await run("environment"), holder, before, revoked, after, downloadsForTheFirstDecrypt: afterFirst, corsHeaders: net.cors(), walletMethods: [...new Set(asked)] };
    });
    save("revoke", { delegationGiven: given.transactionHash, ...r, pass: r.holder.value === a.amount && r.before.value === b.amount && r.revoked.expiryAfter === "0" && r.after.ok === false && /Delegation|not delegated/i.test(r.after.error) });
  },

  /** D4, first half: what each public RPC allows a page to do. */
  async rpcs() {
    await site();
    put("rpcs.json", { urls: Object.values(PUBLIC_RPCS) });
    const r = await withPage(async ({ page, run }) => ({ chrome: page.version, probed: (await run("probe rpcs", 100_000)).results as Record<string, any>[] }));
    const name = (url: string) => Object.entries(PUBLIC_RPCS).find(([, u]) => u === url)![0];
    r.probed = r.probed.map(({ url, ...x }) => ({ rpc: name(url), ...x }));
    r.probed.sort((a, b) => (b.mostBlocks ?? -1) - (a.mostBlocks ?? -1));
    save("rpcs", { ...r, pass: r.probed.some((x) => x.mostBlocks > 0 && x.view === "answers") });
  },
  /** D4, second half: `fresh <rpc> <hours> <window> <lanes>`. The same range is read from our own RPC and compared. */
  async fresh() {
    await site();
    const [rpc, hours, size, lanes] = [process.argv[3] as PublicRpc, Number(process.argv[4]), Number(process.argv[5]), Number(process.argv[6])];
    const own = sources().find((s) => s.openLogs)!;
    const [to, now] = [Number(await own.rpc.blockNumber("finalized")), Math.floor(Date.now() / 1000)];
    const seconds = now - Number((await own.rpc.getBlockHeader(BigInt(to - 100_000))).timestamp);
    const from = to - Math.round((hours * 3600 * 100_000) / seconds) + 1;
    put("range.json", { url: PUBLIC_RPCS[rpc], from, to, size, lanes, budget: 75_000 });
    const { r, ids, received } = await withPage(async ({ page, run, net }) => {
      const { url: _, ...r } = await run("new blocks", 110_000);
      return { r, ids: await page.evaluate<string[]>("window.ids"), received: Object.entries(net.snapshot()).filter(([h]) => h !== "the static site").reduce((n, [, x]) => n + x.bytes, 0) };
    });
    const want: string[] = [];
    if (r.complete) for (let a = from; a <= to; a += 50_000) for (const l of await own.rpc.getLogs({ address: CHAIN.acl, topics: [] }, BigInt(a), BigInt(Math.min(a + 49_999, to)))) want.push(`${l.transactionHash}:${Number(l.logIndex)}`);
    const same = r.complete && ids.length === want.length && ids.every((x, i) => x === want[i]);
    const key = `${rpc}, ${hours} h`;
    const all = { ...(load().fresh ?? {}), [key]: { from, to, ...r, bytesReceived: received, sameAsOurOwnRpc: same, pass: same } };
    save("fresh", { ...all, pass: Object.values(all).some((x: any) => x?.pass) });
  },

  /**
   * D3: the only part of the SDK that wants threads. Zama's 4.6 MB key file comes from .cache/zama when it is there, so
   * that this measures the computation and not the connection.
   */
  async encrypt() {
    await site();
    put("case.json", { token: CHAIN.cUSDCMock });
    const r = await withPage(async ({ page, run, net }) => {
      let served = 0;
      page.on("Fetch.requestPaused", (p, session) => {
        const file = `.cache/zama/${new URL(p.request.url).pathname.split("/").slice(-2).join("-")}`;
        if (!existsSync(file)) return void page.sendTo(session, "Fetch.continueRequest", { requestId: p.requestId });
        served += statSync(file).size;
        void page.sendTo(session, "Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "access-control-allow-origin", value: "*" }], body: readFileSync(file).toString("base64") });
      });
      await page.everySession((s) => page.sendTo(s, "Fetch.enable", { patterns: [{ urlPattern: "*amazonaws.com/PUB-*" }] }));
      return ({ chrome: page.version, environment: await run("environment"), encrypt: await run("encrypt", 110_000), downloads: net.snapshot(), keyBytesFromCache: served });
    });
    save("encrypt", { ...r, pass: r.encrypt.ok === true });
  },
};

const step = process.argv[2] ?? "";
if (!steps[step]) throw new Error(`usage: web-risk.ts ${Object.keys(steps).join(" | ")}`);
try {
  await steps[step]!();
  process.exitCode = load()[step]?.pass ? 0 : 2;
} catch (e) {
  console.error(redact(`${step} failed: ${errorMessage(e)}`));
  process.exitCode = 2;
}
process.exit();
