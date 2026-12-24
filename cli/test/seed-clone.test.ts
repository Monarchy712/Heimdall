import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, parseAbi } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";

/**
 * README, "With test wallets", in a fresh clone: `wallets init`, test BNB for TREASURY, `seed make recording`. The chain is
 * invented, but it keeps two rules of the real one: who has no BNB cannot send, and a payment by an account that was never
 * given the token moves 0 (OpenZeppelin's ERC7984 does not revert then, see FHESafeMath.tryDecrease).
 */
const low = (x: string) => x.toLowerCase();
const chain = vi.hoisted(() => ({ bnb: new Map<string, bigint>(), tokens: new Set<string>(), code: new Map<string, string>(), sent: [] as string[], empty: [] as string[], behind: 0, paid: 0, observer: "0x" + "0".repeat(40), block: 160_000_000 }));
const MINT = parseAbi(["function mint(address to, uint64 amount)", "function wrap(address to, uint256 amount) returns (bytes32)", "function setObserver(address account, address observer)"]);
vi.mock("viem", async (real) => {
  const v = await real<typeof import("viem")>();
  // The code of our contracts is "there": its hash is the one in data/deployments.json.
  return { ...v, keccak256: (x: any, ...r: any[]) => (typeof x === "string" && x.startsWith("hash:") ? x.slice(5) : (v.keccak256 as any)(x, ...r)) };
});
vi.mock("../lib/live.js", async (real) => {
  const l = await real<typeof import("../lib/live.js")>();
  const receipt = () => ({ transactionHash: `0x${String(chain.sent.length).padStart(64, "0")}` as Hex, blockNumber: BigInt(++chain.block), gasUsed: 1n, logs: [], status: "success" });
  const send = async (from: string, to: string | null, data: Hex, value = 0n) => {
    const a = low(l.addressOf(from));
    if ((chain.bnb.get(a) ?? 0n) <= value) throw new Error(`insufficient funds: ${from} has no test BNB`);
    chain.sent.push(from);
    if (value) chain.bnb.set(low(to!), (chain.bnb.get(low(to!)) ?? 0n) + value);
    try {
      const c = decodeFunctionData({ abi: MINT, data });
      if (c.functionName === "setObserver") chain.observer = c.args[1];
      else chain.tokens.add(`${low(to!)} ${low(c.args[0])}`);
    } catch { /* another call */ }
    return receipt() as never;
  };
  return {
    ...l,
    send,
    aclCalls: (from: string) => send(from, CHAIN.acl, "0x"),
    encrypt: async (_n: string, _c: string, values: bigint[]) => ({ handles: values.map((_, i) => `0x${String(i + 1).padStart(64, "0")}`), proof: "0x" }),
    pay: async (from: string, token: string, _to: string, values: bigint[], out: object[] = []) => {
      if (!chain.tokens.has(`${low(token)} ${low(l.addressOf(from))}`)) chain.empty.push(token);
      // One transaction for each amount, as lib/live.ts does it.
      for (const [i, amount] of [...values.entries()].slice(out.length)) {
        if (chain.behind && i === 2 && chain.behind--) throw new Error("nonce too low");
        chain.paid++;
        out.push({ amount, handle: `0x${String(i + 1).padStart(64, "0")}`, tx: (await send(from, token, "0x") as any).transactionHash, block: chain.block, gas: 1n });
      }
      return out;
    },
    allowed: async () => true,
    settled: async () => 0,
    sleep: async () => {},
    pub: () => ({ getCode: async ({ address }: any) => `hash:${chain.code.get(low(address))}`, getBalance: async ({ address }: any) => chain.bnb.get(low(address)) ?? 0n, getBlock: async () => ({ timestamp: 1_800_000_000n }), readContract: async () => chain.observer }),
  };
});

const home = process.cwd();
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "clone-"));
  for (const f of ["seed.json", "labels.json", "deployments.json"]) cpSync(join("data", f), join(dir, "data", f));
  process.chdir(dir);
  for (const d of Object.values(JSON.parse(readFileSync("data/deployments.json", "utf8"))) as any[]) chain.code.set(low(d.address), d.codeHash);
});
afterAll(() => process.chdir(home));

describe("`seed make recording` in a fresh clone, as the README says", () => {
  it("makes a treasury when only TREASURY has test BNB", async () => {
    const { initWallets } = await import("../commands/wallets.js");
    const { seed } = await import("../commands/seed.js");
    const [treasury] = initWallets();
    chain.bnb.set(low(treasury!.address), 10n ** 18n);
    const r = await seed("recording").then((x) => x.treasury.complete, (e: Error) => e.message);
    expect(r).toBe(true);
  });
  it("and if PAYER gets gas by hand, its demo tokens are there too", async () => {
    const { seed } = await import("../commands/seed.js");
    const { addressOf } = await import("../lib/live.js");
    for (const n of ["PAYER", "SEED_AUDITOR"]) chain.bnb.set(low(addressOf(n)), 10n ** 17n);
    const r = await seed("recording").then((x) => x.treasury.complete, (e: Error) => e.message);
    expect(r).toBe(true);
    // data/seed.json says 3,300 and 1,150 demoEUR and 6,400 demoGBP, but nothing was paid.
    expect(chain.empty).toEqual([]);
  });
  it("and what it plants is what a scan can find: the reader that demoEUR really has", async () => {
    const { seed } = await import("../commands/seed.js");
    const { addressOf } = await import("../lib/live.js");
    const { deployments } = await import("../lib/deployments.js");
    const committed = JSON.parse(readFileSync(join(home, "data/seed.json"), "utf8"));
    const real = committed.SHOWCASE.planted.find((p: any) => p.what === "token-level reader").account;
    for (const t of ["DemoToken", "DemoLimitToken"]) chain.tokens.add(`${low(deployments()[t]!.address)} ${low(addressOf("PAYER"))}`);
    const { treasury } = await seed("recording");
    expect(treasury.planted.find((p) => p.what === "token-level reader")!.account).toBe(real);
  });
  it("a node that is a moment behind at the third payment does not make it pay the first two again (`steady`)", async () => {
    const { seed } = await import("../commands/seed.js");
    Object.assign(chain, { behind: 1, paid: 0 });
    await seed("recording");
    expect(chain.paid).toBe(8 + 2 + 1 + 1); // cUSDCMock, demoEUR, demoGBP, demoEUR
  });
});
