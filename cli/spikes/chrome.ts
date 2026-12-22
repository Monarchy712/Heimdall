/** The two things a browser test needs, with no extra package: a static host like GitHub Pages, and headless Chrome. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { gzipSync } from "node:zlib";

const TYPE: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".wasm": "application/wasm" };

/** Serves `dir` under `base` only. Sends a content type and gzip, as GitHub Pages does, and no other header of its own. */
export async function servePages(dir: string, base: string): Promise<{ url: string; close: () => void }> {
  const server = createServer((q, r) => {
    const path = decodeURIComponent(new URL(q.url!, "http://x").pathname);
    const file = join(dir, normalize(path.slice(base.length) || "index.html"));
    if (!path.startsWith(base) || !file.startsWith(dir) || !existsSync(file)) return void r.writeHead(404).end("not found");
    r.writeHead(200, { "content-type": TYPE[extname(file)] ?? "application/octet-stream", "content-encoding": "gzip" }).end(gzipSync(readFileSync(file)));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://localhost:${(server.address() as { port: number }).port}${base}`, close: () => server.close() };
}

type Handler = (params: any, session: string) => void;
export interface Page {
  send: (method: string, params?: object) => Promise<any>;
  on: (method: string, h: Handler) => void;
  /** to the page, or to one of its workers */
  sendTo: (session: string, method: string, params?: object) => Promise<any>;
  /** runs for the page and for every worker, before the worker starts */
  everySession: (f: (session: string) => Promise<unknown>) => Promise<void>;
  evaluate: <T>(expression: string) => Promise<T>;
  /** resolves once `expression` is true in the page */
  until: (expression: string, ms: number) => Promise<void>;
  click: (selector: string) => Promise<void>;
  version: string;
  close: () => Promise<void>;
}

export async function openChrome(): Promise<Page> {
  const profile = mkdtempSync(join(tmpdir(), "heimdall-chrome-"));
  const chrome = spawn("google-chrome", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const ws = await new Promise<string>((ok, no) => {
    let text = "";
    const timer = setTimeout(() => no(new Error("Chrome did not start in 20 s")), 20_000);
    chrome.stderr.on("data", (d) => {
      const m = /ws:\/\/\S+/.exec((text += d));
      if (m) (clearTimeout(timer), ok(m[0]));
    });
    chrome.on("exit", (c) => no(new Error(`Chrome ended with ${c}: ${text.slice(-300)}`)));
  });
  const socket = new WebSocket(ws);
  await new Promise((ok, no) => ((socket.onopen = ok), (socket.onerror = no)));
  let id = 0;
  const waiting = new Map<number, { ok: (x: any) => void; no: (e: Error) => void }>();
  const handlers = new Map<string, Handler[]>();
  const raw = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<any>((ok, no) => {
      waiting.set(++id, { ok, no });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  socket.onmessage = (m) => {
    const d = JSON.parse(String(m.data));
    if (d.id) {
      const w = waiting.get(d.id);
      waiting.delete(d.id);
      d.error ? w?.no(new Error(`${d.error.message}`)) : w?.ok(d.result);
    } else for (const h of handlers.get(d.method) ?? []) h(d.params, d.sessionId);
  };
  const { targetId } = await raw("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await raw("Target.attachToTarget", { targetId, flatten: true });
  const on: Page["on"] = (method, h) => void handlers.set(method, [...(handlers.get(method) ?? []), h]);
  const send: Page["send"] = (method, params) => raw(method, params, sessionId);
  // Workers are targets of their own: attach to them too, so that their downloads are counted.
  const prepare: ((session: string) => Promise<unknown>)[] = [(s) => raw("Network.enable", {}, s)];
  on("Target.attachedToTarget", async (p) => {
    for (const f of prepare) await f(p.sessionId).catch(() => {});
    await raw("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {});
  });
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Network.enable")]);
  const evaluate: Page["evaluate"] = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until: Page["until"] = async (expression, ms) => {
    const end = Date.now() + ms;
    while (!(await evaluate(expression).catch(() => false))) {
      if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${expression.slice(0, 120)}`);
      await new Promise((ok) => setTimeout(ok, 50));
    }
  };
  return {
    send,
    on,
    sendTo: (session, method, params) => raw(method, params, session),
    everySession: async (f) => (prepare.push(f), void (await f(sessionId))),
    evaluate,
    until,
    // A real mouse click, not a call of the button's function.
    click: async (selector) => {
      const p = await evaluate<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...p, button: "left", clickCount: 1 });
    },
    version: (await raw("Browser.getVersion")).product,
    close: async () => {
      const gone = new Promise((ok) => chrome.on("exit", ok));
      await raw("Browser.close").catch(() => chrome.kill());
      await gone;
      socket.close();
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
