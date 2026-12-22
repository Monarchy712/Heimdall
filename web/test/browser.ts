/** Real browsers for the web tests: the installed Chrome and Firefox, driven with puppeteer-core. No browser download. */
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import puppeteer, { type Browser } from "puppeteer-core";

export const SITE = resolve("dist/site");
/** The site under a repository name with a capital letter, like GitHub Pages serves it. */
export const BASE = "/Heimdall/";
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".gz": "application/gzip" };

export async function serve(dir = SITE, change: (path: string, body: Buffer | null) => Buffer | null = (_, b) => b): Promise<{ url: string; close: () => void }> {
  const server: Server = createServer(async (q, s) => {
    const path = decodeURIComponent(new URL(q.url!, "http://x").pathname);
    if (!path.startsWith(BASE)) return void s.writeHead(404).end();
    const name = normalize(path.slice(BASE.length) || "index.html");
    const body = change(name, name.startsWith("..") ? null : await readFile(join(dir, name)).catch(() => null));
    if (!body) return void s.writeHead(404).end("not found");
    s.writeHead(200, { "content-type": TYPES[extname(name)] ?? "application/octet-stream" }).end(body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}${BASE}`, close: () => (server.closeAllConnections(), server.close()) };
}

export type Kind = "chrome" | "firefox";
const CHROME = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"];
const FIREFOX = ["/snap/firefox/current/usr/lib/firefox/firefox", "/usr/lib/firefox/firefox"];
/** A fresh profile every time, removed at the end. It is never the person's own browser profile. */
export async function launch(kind: Kind): Promise<{ browser: Browser; close: () => Promise<void> }> {
  const executablePath = (kind === "chrome" ? CHROME : FIREFOX).find((p) => existsSync(p));
  if (!executablePath) throw new Error(`${kind} is not installed`);
  const root = join(process.env.HEIMDALL_TMP ?? tmpdir(), "heimdall-browser");
  mkdirSync(root, { recursive: true });
  const userDataDir = mkdtempSync(join(root, `${kind}-`));
  const browser = await puppeteer.launch({ browser: kind, executablePath, userDataDir, headless: true, args: kind === "chrome" ? ["--no-first-run", "--disable-extensions", "--disable-background-networking"] : [], ...(kind === "firefox" ? { env: { ...process.env, HOME: homedir() } } : {}) });
  return {
    browser,
    close: async () => {
      await browser.close().catch(() => {});
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
