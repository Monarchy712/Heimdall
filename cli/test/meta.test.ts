import { encodeAbiParameters, parseAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { readMeta } from "../lib/meta.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { mockChain } from "./mockchain.js";
import { A, encode, World } from "./world.js";

const logs = new World().transfer("T", "payer", "holder", "a1").events.map(encode);
const text = (s: string) => encodeAbiParameters(parseAbiParameters("string"), [s]);
/** Refuses the first `busy` calls of each kind, like a public provider under load. */
const node = (busy: number, message: string, o: Partial<Rpc> = {}): Rpc => {
  const seen = new Map<string, number>();
  const first = (k: string) => {
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n <= busy) throw new Error(message);
  };
  return {
    ...mockChain([]),
    getCode: async (a: Hex) => (first(`code${a}`), a === A("T") ? "0x6001" : "0x"),
    call: async (_a: Hex, data: Hex) => (first(data), data.startsWith("0x95d89b41") ? text("cUSD") : `0x${"6".padStart(64, "0")}`),
    ...o,
  };
};

describe("what a contract is called and whether it is one", () => {
  it("waits when the provider is busy, instead of writing down that a token has no name", async () => {
    const m = await readMeta(node(2, "HTTP request failed. | Too Many Requests | status 429"), logs, 1n, undefined, { waitMs: 1 });
    expect(m.tokens[A("T")]).toEqual({ symbol: "cUSD", decimals: 6 });
    expect(m.contracts).toEqual([A("T")]);
  });

  it("gives up with an error if the provider stays busy or breaks: no answer is not an answer", async () => {
    await expect(readMeta(node(99, "status 429"), logs, 1n, undefined, { waitMs: 0 })).rejects.toThrow("429");
    const broken = node(0, "", { call: async () => Promise.reject(new Error("HTTP request failed. | fetch failed")) });
    await expect(readMeta(broken, logs, 1n, undefined, { waitMs: 0 })).rejects.toThrow("fetch failed");
  });

  it("a contract without a name has no name", async () => {
    const reverts = node(0, "", { call: async () => Promise.reject(new Error("execution reverted")) });
    expect((await readMeta(reverts, logs, 1n)).tokens[A("T")]).toEqual({ symbol: "", decimals: null });
    const empty = node(0, "", { call: async () => "0x" });
    expect((await readMeta(empty, logs, 1n)).tokens[A("T")]).toEqual({ symbol: "", decimals: null });
  });
});
