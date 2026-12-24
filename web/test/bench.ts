import { gzipSync } from "node:zlib";
import { CHAIN } from "../../cli/lib/chains.js";
import type { BrowserContext, HTTPRequest, Page } from "puppeteer-core";
import { launch, serve, type Kind } from "./browser.js";
import { MockChain, NOW, providerAt } from "./chain.js";
import type { person } from "./world.js";

/** The wallet that the page finds. It signs nothing: the mock chain just takes what it is asked to send. */
export interface TestWallet {
  account: string;
  chainId: number;
  /** throws like a wallet does when the person says no */
  answer?: (method: string, params: any[]) => Promise<unknown> | unknown;
  asked: string[];
  signer?: ReturnType<typeof person>;
}
export const wallet = (account: string, o: Partial<TestWallet> = {}): TestWallet => ({ account, chainId: 97, asked: [], ...o });
const refusal = (code: number, message: string) => Object.assign(new Error(message), { code });
export const rejected = () => {
  throw refusal(4001, "User rejected the request.");
};

export interface Visit {
  page: Page;
  chain: MockChain;
  wallet: TestWallet | null;
  /** console errors and hosts that the page tried to reach without permission */
  problems: string[];
  /** everything the page sent to a provider or the relayer, in both browsers */
  posts: string[];
  hosts: Set<string>;
  text(): Promise<string>;
  /** wait until the page shows this text */
  sees(text: string | RegExp, ms?: number): Promise<void>;
  click(name: string | RegExp): Promise<void>;
  go(route: string): Promise<void>;
  /** the page is told what a wallet extension would tell it */
  emit(event: string, value: unknown): Promise<void>;
  close(): Promise<void>;
}
export interface Options {
  chain: MockChain;
  route?: string;
  wallet?: TestWallet | null;
  width?: number;
  scheme?: "light" | "dark";
  /** how much faster the page's clock runs */
  speed?: number;
  onRequest?: (r: HTTPRequest, chain: MockChain) => Promise<boolean>;
}

/** What a person does with a page: read it, click, go somewhere. */
export function drive(page: Page, url: string, problems: string[] = []): Pick<Visit, "text" | "sees" | "click" | "go"> {
  const text = () => page.evaluate(() => document.body.innerText);
  return {
    text,
    async sees(t, ms = 8_000) {
      const until = Date.now() + ms;
      for (;;) {
        const now = await text().catch(() => "");
        if (typeof t === "string" ? now.includes(t) : t.test(now)) return;
        if (Date.now() > until) throw new Error(`the page never showed ${String(t)}. It shows:\n${now.slice(0, 1_800)}\n${problems.join("\n")}`);
        await new Promise((r) => setTimeout(r, 50));
      }
    },
    async click(name) {
      const until = Date.now() + 6_000;
      for (;;) {
        const hit = await page.evaluateHandle(
          (source: string, isRegex: boolean) => {
            const want = isRegex ? new RegExp(source) : null;
            return [...document.querySelectorAll<HTMLElement>("button:not(:disabled), a, summary")].find((e) => (want ? want.test(e.innerText) || want.test(e.getAttribute("aria-label") ?? "") : e.innerText.trim() === source)) ?? null;
          },
          typeof name === "string" ? name : name.source,
          typeof name !== "string",
        );
        const e = hit.asElement();
        // The page can draw itself again between the two steps. Then nothing was clicked, and a person would click again.
        const clicked = e && (await (e as any).click().then(() => true, (x: Error) => (/not clickable|detached|not an Element/i.test(x.message) && Date.now() < until ? false : Promise.reject(x))));
        if (clicked) return;
        if (Date.now() > until) throw new Error(`there is no button ${String(name)}. The page shows:\n${(await text()).slice(0, 1_500)}`);
        await new Promise((r) => setTimeout(r, 50));
      }
    },
    go: async (route) => void (await page.goto(`${url}${route}`)),
  };
}
/** Puts a wallet into the page that announces itself like an extension does (EIP-6963). `answer` runs outside the page, so the page never sees a key. */
export async function installWallet(page: Page, answer: (method: string, params: any[]) => Promise<unknown>): Promise<void> {
  await page.exposeFunction("__wallet", async (method: string, params: string) => {
    try {
      return JSON.stringify({ ok: (await answer(method, JSON.parse(params) as any[])) ?? null });
    } catch (e) {
      return JSON.stringify({ error: { code: (e as { code?: number }).code ?? -32603, message: (e as Error).message } });
    }
  });
  await page.evaluateOnNewDocument(() => {
    const listeners = new Map<string, Set<(x: unknown) => void>>();
    const provider = {
      request: async ({ method, params }: { method: string; params?: unknown }) => {
        const r = JSON.parse(await (window as any).__wallet(method, JSON.stringify(params ?? [])));
        if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
        return r.ok;
      },
      on: (e: string, f: (x: unknown) => void) => void (listeners.get(e) ?? listeners.set(e, new Set()).get(e)!).add(f),
      removeListener: (e: string, f: (x: unknown) => void) => void listeners.get(e)?.delete(f),
    };
    (window as any).__emit = (e: string, v: unknown) => listeners.get(e)?.forEach((f) => f(v));
    const detail = Object.freeze({ info: { uuid: "1", rdns: "test.wallet", name: "Test Wallet", icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" }, provider });
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  });
}
/** Zama's network cannot answer in a test. This puts a number where the page keeps the relayer's refusal, as if it had answered. */
export async function answers(v: Pick<Visit, "page">, value: string): Promise<void> {
  await v.page.evaluateOnNewDocument((n: string) => {
    const set = Map.prototype.set;
    Map.prototype.set = function (k: unknown, x: any) {
      return set.call(this, k, typeof k === "string" && /^0x[0-9a-f]{40}\|0x[0-9a-f]{64}/.test(k) && x?.state === "not read" ? { state: "read", value: BigInt(n), ms: 1 } : x);
    };
  }, value);
  await v.page.reload();
}
/** Sign what a wallet gets with eth_signTypedData_v4. */
export function signTyped(signer: { signTypedData: (o: never) => Promise<string> }, json: string): Promise<string> {
  const { types, ...rest } = JSON.parse(json) as { types: Record<string, unknown> };
  delete types.EIP712Domain;
  return signer.signTypedData({ types, ...rest } as never);
}

const RELAYER = new URL(CHAIN.relayerUrl).host;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

export async function openBench(kind = (process.env.BROWSER ?? "chrome") as Kind) {
  let current: MockChain | null = null;
  const files = new Map<BrowserContext, MockChain>();
  const site = await serve();
  const { browser, close } = await launch(kind);
  const open = async (o: Options): Promise<Visit> => {
    current = o.chain;
    const context = await browser.createBrowserContext();
    files.set(context, o.chain);
    const page = await context.newPage();
    const problems: string[] = [];
    const posts: string[] = [];
    const hosts = new Set<string>();
    page.on("pageerror", (e) => problems.push(`error: ${(e as Error).message}`));
    page.on("console", (m) => m.type() === "error" && !/Failed to load resource|Cross-Origin Request Blocked|NetworkError/.test(m.text()) && problems.push(`console: ${m.text().slice(0, 300)}`));
    await page.setViewport({ width: o.width ?? 1280, height: 900 });
    if (o.scheme && kind === "chrome") await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: o.scheme }]);
    const w = o.wallet ?? null;
    if (w)
      await installWallet(page, async (method, p) => {
        w.asked.push(method);
        const own = await w.answer?.(method, p);
        if (own !== undefined) return own;
        switch (method) {
          case "eth_requestAccounts":
          case "eth_accounts":
            return [w.account];
          case "eth_chainId":
            return `0x${w.chainId.toString(16)}`;
          case "wallet_switchEthereumChain":
            w.chainId = Number(p[0].chainId);
            return null;
          case "eth_signTypedData_v4":
            return signTyped(w.signer!, p[1]);
          case "eth_sendTransaction":
            if (Number(p[0].chainId) !== w.chainId) throw refusal(-32602, "Provided chainId must match the active chainId");
            return o.chain.send(p[0].from, p[0].to, p[0].data);
          default:
            throw refusal(4200, `no ${method}`);
        }
      });
    await page.evaluateOnNewDocument(
      (now: number, speed: number) => {
        const real = Date.now.bind(Date);
        const start = real();
        Date.now = () => now + (real() - start) * speed;
        if (speed !== 1) {
          const later = window.setTimeout.bind(window);
          window.setTimeout = ((f: () => void, ms = 0, ...a: unknown[]) => later(f, ms / speed, ...a)) as typeof window.setTimeout;
        }
      },
      NOW * 1000 - 10_000_000 + o.chain.head * 1000 + 3_000,
      o.speed ?? 1,
    );
    /** One provider's HTTP answer. null: the connection fails. */
    const provide = async (host: string, post: string): Promise<{ status: number; body: string } | null> => {
      posts.push(`post ${host} ${post}`);
      const name = providerAt(host);
      hosts.add(host);
      if (host === RELAYER && o.chain.relayer !== "down")
        return o.chain.relayer === "busy"
          ? { status: 429, body: `{"status":"failed","error":{"label":"rate_limited","message":"Too many requests"}}` }
          : { status: 400, body: JSON.stringify({ status: "failed", requestId: "1", error: { label: "not_allowed_on_host_acl", message: o.chain.relayerSays } }) };
      const f = name && o.chain.failures.get(name);
      if (!name || f === "down") return null;
      if (f === "busy") return { status: 429, body: `{"error":"Too Many Requests"}` };
      type Q = { id: number; method: string; params: any[] };
      const body = JSON.parse(post) as Q | Q[];
      const one = async (q: Q) => {
        try {
          return { jsonrpc: "2.0", id: q.id, result: await o.chain.rpc(name, q.method, q.params) };
        } catch (e) {
          return { jsonrpc: "2.0", id: q.id, error: { code: -32000, message: (e as Error).message, ...((e as { data?: string }).data ? { code: 3, data: (e as { data?: string }).data } : {}) } };
        }
      };
      return { status: 200, body: JSON.stringify(Array.isArray(body) ? await Promise.all(body.map(one)) : await one(body)) };
    };
    // Firefox's automation cannot read what a page posts, so there the page's own fetch hands it over. The content
    // security policy is then not in the way: the live flow and the tests in Chrome cover it.
    if (kind === "firefox") {
      await page.exposeFunction("__rpc", async (host: string, post: string) => JSON.stringify(await provide(host, post)));
      await page.evaluateOnNewDocument(() => {
        const real = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
          if (url.host === location.host || init?.method !== "POST") return real(input, init);
          const r = JSON.parse(await (window as any).__rpc(url.host, String(init.body)));
          if (!r) throw new TypeError("NetworkError when attempting to fetch resource.");
          return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
        };
      });
    }
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      void (async () => {
        const url = new URL(r.url());
        if (url.protocol === "data:" || url.protocol === "blob:") return r.continue();
        if (o.onRequest && (await o.onRequest(r, o.chain))) return;
        if (url.host === new URL(site.url).host) {
          const data = /\/data\/(.+)$/.exec(url.pathname)?.[1];
          if (!data) return r.continue();
          const v = await Promise.resolve(o.chain.site(data)).then((x) => ({ x }), () => null);
          if (!v) return r.abort("failed");
          const text = JSON.stringify(v.x);
          return r.respond(v.x === null ? { status: 404, body: "not found" } : data.endsWith(".gz") ? { status: 200, contentType: "application/gzip", body: gzipSync(text) } : { status: 200, contentType: "application/json", body: text });
        }
        if (r.method() === "OPTIONS") return r.respond({ status: 204, headers: CORS });
        const a = await provide(url.host, r.postData() ?? (await r.fetchPostData()) ?? "null");
        if (!a) return r.abort("failed");
        return r.respond({ status: a.status, headers: CORS, contentType: "application/json", body: a.body });
      })().catch((e: unknown) => {
        if (!/closed|detached|not found|no such request/i.test(String(e))) problems.push(`bench: ${String(e).slice(0, 200)}`);
      });
    });
    const hand = drive(page, site.url, problems);
    const v: Visit = {
      page,
      chain: o.chain,
      wallet: w,
      problems,
      posts,
      hosts,
      ...hand,
      emit: (event, value) => page.evaluate((e: string, x: string) => (window as any).__emit(e, JSON.parse(x)), event, JSON.stringify(value)),
      close: async () => {
        files.delete(context);
        await context.close().catch(() => {});
      },
    };
    await v.go(o.route ?? "");
    return v;
  };
  return { open, url: site.url, close: async () => (await close(), site.close()) };
}
export type Bench = Awaited<ReturnType<typeof openBench>>;
