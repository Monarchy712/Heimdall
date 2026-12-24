import { createPublicClient, createWalletClient, custom, http, type Address } from "viem";
import { yesToTheCheck } from "../../cli/core/anyway.js";
import { low } from "../../cli/core/events.js";
import { notRead, type NotRead } from "../../cli/core/refusal.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { PUBLIC_RPCS, type PublicRpc } from "../../cli/lib/public-rpcs.js";
import type { Hex } from "../../cli/lib/rpc.js";
import { PROVIDERS } from "./site.js";
import { Cell } from "./store.js";
import { wallet, type Wallet } from "./wallet.js";

/**
 * Reading an amount with Zama's SDK (P5-E1, E2). A decrypted amount exists only in this object, in the memory of this
 * page. It is never written to the address bar, a log, a file or the browser's storage, and is gone when the page closes.
 */
export type Reading = { state: "asking"; since: number } | { state: "read"; value: bigint; ms: number } | { state: "not read"; why: NotRead; ms: number; anyway: boolean };
export const readings = new Cell<ReadonlyMap<string, Reading>>(new Map());
/** By wallet: after a switch to another account, what the first one read is not on screen. By token: a fake one can repeat a value. */
export const keyOf = (account: string, amount: Hex, contract: string) => `${low(account)}|${amount}|${low(contract)}`;
const put = (key: string, r: Reading) => readings.set(new Map(readings.value).set(key, r));

/** Keeps the session's key and permit, and refuses the SDK's cache of decrypted values: a cached amount would look like access. */
class NoAmounts {
  private kept = new Map<string, unknown>();
  get = async <T>(key: string): Promise<T | null> => (this.kept.get(key) as T | undefined) ?? null;
  set = async <T>(key: string, value: T): Promise<void> => {
    if (!key.startsWith("zama:decrypt")) this.kept.set(key, value);
  };
  delete = async (key: string): Promise<void> => void this.kept.delete(key);
}

const made = new Map<string, Promise<{ decryption: import("@zama-fhe/sdk").ZamaSDK["decryption"] }>>();
/** By account, so that asking anyway needs no second signature. */
const stores = new Map<string, NoAmounts>();
/**
 * One SDK for each account, loaded the first time somebody reads: it is larger than the rest of the page.
 * `anyway`: its own check of the access list always hears "yes", so the request reaches Zama's relayer (P6-B3).
 */
function sdkFor(w: Wallet, anyway: boolean) {
  const account = `${w.found.id}|${low(w.account)}`;
  const key = `${account}|${anyway}`;
  const storage = stores.get(account) ?? new NoAmounts();
  stores.set(account, storage);
  let s = made.get(key);
  if (!s) {
    s = (async () => {
      const [{ ZamaSDK }, { createConfig }, { web }, { bscTestnet }] = await Promise.all([import("@zama-fhe/sdk"), import("@zama-fhe/sdk/viem"), import("@zama-fhe/sdk/web"), import("@zama-fhe/sdk/chains")]).catch(() => {
        throw Object.assign(new Error("the page was updated"), { name: "PageUpdated" });
      });
      // The SDK reads the access list itself, from one node: take the first that answers now.
      let network: string | null = null;
      for (const p of PROVIDERS.views) {
        if (await p.rpc.blockNumber("latest").catch(() => null)) {
          network = PUBLIC_RPCS[p.name as PublicRpc];
          break;
        }
      }
      if (!network) throw new Error("no public node answered, so the access list could not be read");
      const real = createPublicClient({ chain: CHAIN.viem, transport: http(network) });
      const request = async (q: { method: string; params?: unknown }) => yesToTheCheck(q.method, (q.params ?? []) as unknown[]) ?? (await real.request(q as never));
      const chain = { ...bscTestnet, network: anyway ? ({ request } as never) : network };
      const publicClient = anyway ? createPublicClient({ chain: CHAIN.viem, transport: custom({ request }) }) : real;
      const walletClient = createWalletClient({ account: w.account, chain: CHAIN.viem, transport: custom(w.found.provider as never) });
      return new ZamaSDK(createConfig({ chains: [chain], publicClient: publicClient as never, walletClient: walletClient as never, relayers: { [chain.id]: web() } as never, storage: storage as never, telemetry: "off" }));
    })();
    made.set(key, s);
    s.catch(() => made.delete(key));
  }
  return s;
}

const LIMIT = 60_000;
const answered = new Set<string>();
/** `delegator`: the holder, when the wallet asks as its delegate. `anyway`: after the SDK's check refused, ask the network too. */
export async function readAmount(amount: Hex, contract: string, delegator: string | null, anyway = false): Promise<Reading | null> {
  const w = wallet.value;
  if (!w) return null;
  const key = keyOf(w.account, amount, contract);
  if (readings.value.get(key)?.state === "asking") return null;
  const began = Date.now();
  put(key, { state: "asking", since: began });
  let r: Reading;
  try {
    const { decryption } = await sdkFor(w, anyway);
    const input = [{ encryptedValue: amount, contractAddress: contract as Address }];
    // The SDK keeps trying while the relayer is busy. A person needs an answer, also if it is "not now".
    const limit = answered.has(w.account) ? LIMIT : LIMIT * 3; // the first time, the wallet waits for a signature
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(Object.assign(new Error("no answer"), { name: "TooLate" })), limit)));
    const asked = (delegator ? decryption.delegatedDecryptValues(input, delegator as Address) : decryption.decryptValues(input)) as Promise<Record<Hex, unknown>>;
    const out = await Promise.race([asked, late]).finally(() => clearTimeout(timer));
    answered.add(w.account);
    r = { state: "read", value: BigInt(out[amount] as bigint), ms: Date.now() - began };
  } catch (e) {
    r = { state: "not read", why: notRead(e), ms: Date.now() - began, anyway };
  }
  put(key, r);
  return r;
}
/** Several amounts of the wallet's own, at once, for one check in the page. They are returned and kept nowhere. */
export async function readTogether(amounts: Hex[], contract: string): Promise<bigint[] | NotRead> {
  const w = wallet.value;
  if (!w) return notRead(new Error("no wallet is connected"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { decryption } = await sdkFor(w, false);
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(Object.assign(new Error("no answer"), { name: "TooLate" })), answered.has(w.account) ? LIMIT : LIMIT * 3)));
    const out = (await Promise.race([decryption.decryptValues(amounts.map((a) => ({ encryptedValue: a, contractAddress: contract as Address }))), late])) as Record<Hex, unknown>;
    answered.add(w.account);
    return amounts.map((a) => BigInt(out[a] as bigint));
  } catch (e) {
    return notRead(e);
  } finally {
    clearTimeout(timer);
  }
}
/** 1234500 with 6 decimals is "1.2345". Without known decimals the plain number is shown, and that it is one. */
export function amountText(value: bigint, decimals: number | null | undefined): string {
  if (decimals === null || decimals === undefined) return `${value.toLocaleString("en-US")} of the smallest unit (this page does not know the token's decimals)`;
  if (!decimals) return value.toLocaleString("en-US");
  const s = value.toString().padStart(decimals + 1, "0");
  const rest = s.slice(-decimals).replace(/0+$/, "").padEnd(2, "0");
  return `${BigInt(s.slice(0, -decimals)).toLocaleString("en-US")}.${rest}`;
}
