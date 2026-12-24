import { CHAIN } from "../../cli/lib/chains.js";
import { printable } from "../../cli/lib/errors.js";
import type { Hex } from "../../cli/lib/rpc.js";
import { PUBLIC_RPCS } from "../../cli/lib/public-rpcs.js";
import { Cell } from "./store.js";
import { EXPLORER } from "./site.js";

/** Wallets in the browser, found with EIP-6963: each one announces itself, so two wallets do not fight over one name. */
export interface Eip1193 {
  request(r: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, f: (x: never) => void): void;
  removeListener?(event: string, f: (x: never) => void): void;
}
export interface Found {
  /** its own number for this page view. Two extensions can give the same `rdns`, on purpose, and both must be offered */
  id: string;
  rdns: string;
  name: string;
  icon: string | null;
  provider: Eip1193;
}
export const found = new Cell<Found[]>([]);
const add = (f: Found) => {
  if (!found.value.some((x) => x.id === f.id || x.provider === f.provider)) found.set([...found.value, f]);
};
addEventListener("eip6963:announceProvider", (e) => {
  const d = (e as CustomEvent<{ info: { uuid: string; rdns: string; name: string; icon: string }; provider: Eip1193 }>).detail;
  // The name and the picture are the wallet's own text. The picture is used only if it is inside the message.
  if (d?.info && d.provider) add({ id: String(d.info.uuid), rdns: String(d.info.rdns), name: String(d.info.name).slice(0, 40), icon: /^data:image\//.test(d.info.icon) ? d.info.icon : null, provider: d.provider });
});
dispatchEvent(new Event("eip6963:requestProvider"));
setTimeout(() => {
  const old = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  if (!found.value.length && old) add({ id: "window.ethereum", rdns: "window.ethereum", name: "Browser wallet", icon: null, provider: old });
  void reconnect();
}, 200);

export interface Wallet {
  found: Found;
  account: Hex;
  chainId: number;
}
export const wallet = new Cell<Wallet | null>(null);
export const walletError = new Cell<string | null>(null);
const KEY = "heimdall.wallet";

/** What a wallet's error means, in plain words. 4001 and -32002 are from EIP-1193 and EIP-1474. */
export function walletProblem(e: unknown): { code: number | null; text: string } {
  const code = Number((e as { code?: unknown })?.code ?? (e as { cause?: { code?: unknown } })?.cause?.code) || null;
  if (code === 4001) return { code, text: "You rejected the request in your wallet. Nothing was sent." };
  if (code === -32002) return { code, text: "Your wallet already has a request open. Open the wallet and answer it first." };
  if (code === 4100) return { code, text: "Your wallet does not allow this account to be used here. Connect it again." };
  const m = printable(String((e as { message?: unknown })?.message ?? e).split("\n")[0]!);
  return { code, text: `Your wallet answered: ${m}` };
}

let stop = () => {};
async function use(f: Found, accounts: unknown): Promise<void> {
  const account = (accounts as Hex[])[0];
  if (!account) return disconnect();
  const chainId = Number(await f.provider.request({ method: "eth_chainId" }));
  stop();
  // Not every wallet can take its listeners away. After "Disconnect" they must not change anything any more.
  let on = true;
  const accountsChanged = (a: Hex[]) => void (on && (a[0] ? wallet.set({ ...wallet.value!, account: a[0] }) : disconnect()));
  const chainChanged = (c: Hex) => void (on && wallet.set({ ...wallet.value!, chainId: Number(c) }));
  const gone = () => void (on && disconnect());
  f.provider.on?.("accountsChanged", accountsChanged as never);
  f.provider.on?.("chainChanged", chainChanged as never);
  f.provider.on?.("disconnect", gone as never);
  stop = () => {
    on = false;
    f.provider.removeListener?.("accountsChanged", accountsChanged as never);
    f.provider.removeListener?.("chainChanged", chainChanged as never);
    f.provider.removeListener?.("disconnect", gone as never);
  };
  try {
    sessionStorage.setItem(KEY, f.rdns);
  } catch {
    // private mode: the wallet has to be connected again after a reload
  }
  walletError.set(null);
  wallet.set({ found: f, account, chainId });
}
export async function connect(f: Found): Promise<void> {
  walletError.set(null);
  try {
    await use(f, await f.provider.request({ method: "eth_requestAccounts" }));
  } catch (e) {
    walletError.set(walletProblem(e).text);
  }
}
/** After a reload: ask without a pop-up. A wallet that forgot the site answers with no account. */
async function reconnect(): Promise<void> {
  let rdns: string | null = null;
  try {
    rdns = sessionStorage.getItem(KEY);
  } catch {
    return;
  }
  const same = found.value.filter((x) => x.rdns === rdns);
  const f = same[0];
  // If two of them have this name, the person has to choose again.
  if (!f || same.length > 1 || wallet.value) return;
  const accounts = await f.provider.request({ method: "eth_accounts" }).catch(() => []);
  if ((accounts as Hex[]).length) await use(f, accounts).catch(() => {});
}
export function disconnect(): void {
  stop();
  stop = () => {};
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing was kept
  }
  wallet.set(null);
}

const HEX_CHAIN = `0x${CHAIN.id.toString(16)}`;
export async function switchChain(): Promise<void> {
  const w = wallet.value;
  if (!w) return;
  walletError.set(null);
  try {
    try {
      await w.found.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: HEX_CHAIN }] });
    } catch (e) {
      // 4902: the wallet does not know this chain yet (EIP-3085)
      if (walletProblem(e).code !== 4902 && !/unrecognized chain/i.test(String((e as Error)?.message))) throw e;
      await w.found.provider.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: HEX_CHAIN, chainName: "BNB Smart Chain Testnet", nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 }, rpcUrls: [PUBLIC_RPCS.publicnode], blockExplorerUrls: [EXPLORER] }],
      });
    }
    const chainId = Number(await w.found.provider.request({ method: "eth_chainId" }));
    if (wallet.value) wallet.set({ ...wallet.value, chainId });
  } catch (e) {
    walletError.set(walletProblem(e).text);
  }
}
