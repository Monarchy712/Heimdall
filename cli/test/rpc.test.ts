import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isFatal } from "../lib/errors.js";
import { errorMessage } from "../lib/log.js";
import { makeRpc } from "../lib/rpc.js";

// Seen live on 22 Dec 2026: thirdweb's daily allowance was used up, and it said "Retry-After: 22891". viem waits that long.
describe("a provider that asks us to come back later", () => {
  let server: Server;
  let url = "";
  let asked = 0;
  let after = "22891";
  let busyFor = Infinity;
  beforeAll(async () => {
    server = createServer((q, r) => {
      let body = "";
      q.on("data", (d) => (body += d));
      q.on("end", () => {
        asked++;
        if (asked <= busyFor) return void r.writeHead(429, { "retry-after": after, "content-type": "application/json" }).end(JSON.stringify({ error: "Rate limit exceeded" }));
        const x = JSON.parse(body) as { id: number }[] | { id: number };
        const one = (i: { id: number }) => ({ jsonrpc: "2.0", id: i.id, result: "0x61" });
        r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array.isArray(x) ? x.map(one) : one(x)));
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  it("in hours: the call fails within seconds, so that the next provider can be asked", async () => {
    const e = await makeRpc(url, undefined, { retryCount: 1 }).chainId().then(() => null, errorMessage);
    expect(e).toMatch(/no free requests left for 382 minutes/);
    expect(isFatal(e!)).toBe(true);
  }, 5_000);
  it("in a second: it waits and gets the answer", async () => {
    [asked, after, busyFor] = [0, "1", 1];
    const start = Date.now();
    expect(await makeRpc(url, undefined, { retryCount: 1 }).chainId()).toBe(97);
    expect(Date.now() - start).toBeGreaterThan(900);
  }, 5_000);
});
