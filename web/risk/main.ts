/**
 * P4-D: does everything the web app needs work on a static page, under a subpath, without special headers?
 * The page holds no key and no private RPC URL. It signs through `window.ethereum`, like any wallet page.
 */
import { MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheChain } from "@zama-fhe/sdk/chains";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import { createPublicClient, createWalletClient, custom, http, type Address, type EIP1193Provider } from "viem";
import { bscTestnet } from "viem/chains";
import { toEvent } from "../../cli/core/events.js";
import { exposure } from "../../cli/core/exposure.js";
import { fixPlan } from "../../cli/core/fix.js";
import { reduce } from "../../cli/core/reducer.js";
import { scanReport } from "../../cli/core/report.js";
import type { HolderFile } from "../../cli/core/slice.js";
import { ACL_ABI } from "../../cli/lib/abi.js";
import { CHAIN } from "../../cli/lib/chains.js";
import type { Hex } from "../../cli/lib/rpc.js";
import { download, probe } from "./rpcs.js";

declare global {
  interface Window {
    ethereum: EIP1193Provider;
  }
}
/** What the test runner prepared: public addresses and handles only. */
interface Case {
  holder: Address;
  delegate: Address;
  token: Address;
  holderReads: Hex;
  delegateReadsBefore: Hex;
  delegateRefusedAfter: Hex;
}
const RPC = "https://bsc-testnet.rpc.sentio.xyz"; // keyless and public
const pub = createPublicClient({ chain: bscTestnet, transport: http(RPC) });
const file = async <T>(name: string) => (await fetch(`./${name}`)).json() as Promise<T>;
const me = async () => (await window.ethereum.request({ method: "eth_requestAccounts" }))[0]!;

async function sdk() {
  const account = await me();
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport: custom(window.ethereum) });
  const chain = { ...fheChain, network: RPC };
  return new ZamaSDK(createConfig({ chains: [chain], publicClient: pub as never, walletClient: walletClient as never, relayers: { [chain.id]: web() } as never, storage: new MemoryStorage(), telemetry: "off" }));
}
async function read(handle: Hex, contractAddress: Address, delegator?: Address) {
  const s = await sdk();
  const input = [{ encryptedValue: handle, contractAddress }];
  try {
    const r = delegator ? await s.decryption.delegatedDecryptValues(input, delegator) : await s.decryption.decryptValues(input);
    return { account: await me(), handle, ok: true, value: String((r as Record<Hex, unknown>)[handle]) };
  } catch (e) {
    return { account: await me(), handle, ok: false, error: `${(e as Error).name}: ${(e as Error).message}`.slice(0, 300) };
  }
}

const steps: Record<string, () => Promise<unknown>> = {
  environment: async () => ({ path: location.pathname, crossOriginIsolated, sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined", secureContext: isSecureContext, cores: navigator.hardwareConcurrency }),
  "holder decrypts": async () => {
    const c = await file<Case>("case.json");
    return read(c.holderReads, c.token);
  },
  "delegate decrypts": async () => {
    const c = await file<Case>("case.json");
    return read(c.delegateReadsBefore, c.token, c.holder);
  },
  /** The same plan as on the command line, sent by the holder's wallet. "Ended" is said only after a public RPC agrees. */
  "holder revokes": async () => {
    const c = await file<Case>("case.json");
    const f = await file<HolderFile>("holder.json");
    const e = exposure(reduce(f.logs.map(toEvent), f.asOf.block), c.holder, f.asOf.timestamp, f.meta);
    const finding = fixPlan(e).findings.find((x) => x.call && x.account === c.delegate);
    if (!finding?.call) throw new Error("the plan has no call for this delegate");
    const account = await me();
    if (account.toLowerCase() !== c.holder.toLowerCase() || (await window.ethereum.request({ method: "eth_chainId" })) !== "0x61") throw new Error("wrong wallet or chain");
    const wallet = createWalletClient({ account, chain: bscTestnet, transport: custom(window.ethereum) });
    const tx = await wallet.sendTransaction({ to: finding.call.to, data: finding.call.data });
    const receipt = await pub.waitForTransactionReceipt({ hash: tx, pollingInterval: 500 });
    const expiry = await pub.readContract({ address: CHAIN.acl, abi: ACL_ABI, functionName: "getUserDecryptionDelegationExpirationDate", args: [c.holder, c.delegate, c.token], blockNumber: receipt.blockNumber });
    return { finding: finding.id, text: finding.call.text, tx, status: receipt.status, block: Number(receipt.blockNumber), gas: String(receipt.gasUsed), expiryAfter: String(expiry) };
  },
  "delegate decrypts again": async () => {
    const c = await file<Case>("case.json");
    return read(c.delegateRefusedAfter, c.token, c.holder);
  },
  /** The threaded part of the SDK is for encryption only. Heimdall never encrypts, but this shows the fallback works. */
  encrypt: async () => {
    const c = await file<Case>("case.json");
    const r = await (await sdk()).encrypt({ contractAddress: c.token, userAddress: await me(), values: [{ type: "euint64", value: 1n }] });
    return { ok: true, values: r.encryptedValues.length };
  },
  /** D4: every public RPC at once, then all new blocks from one of them. */
  "probe rpcs": async () => ({ results: await Promise.all((await file<{ urls: string[] }>("rpcs.json")).urls.map(probe)) }),
  "new blocks": async () => {
    const c = await file<{ url: string; from: number; to: number; size: number; lanes: number; budget: number }>("range.json");
    const { ids, ...r } = await download(c.url, c.from, c.to, c.size, c.lanes, c.budget);
    (window as unknown as { ids: string[] }).ids = ids; // the runner compares them with another provider's list
    return r;
  },
  /** D5: the command line's own code, on one holder's file. */
  scan: async () => {
    const started = performance.now();
    const f = await file<HolderFile>("holder.json");
    const loaded = performance.now();
    const r = scanReport(f.holder, f.logs.map(toEvent), f.meta, f.asOf, f.labels);
    return { events: f.logs.length, loadMs: Math.round(loaded - started), scanMs: Math.round(performance.now() - loaded), hash: r.hashes.report, conclusion: r.summary.conclusion };
  },
};

const out = document.querySelector("#log")!;
for (const [name, run] of Object.entries(steps)) {
  const b = document.createElement("button");
  b.textContent = name;
  b.addEventListener("click", async () => {
    b.dataset.state = "running";
    const t = performance.now();
    const r = await run().catch((e: unknown) => ({ failed: `${(e as Error).name}: ${(e as Error).message}`.slice(0, 600) }));
    const line = { step: name, ms: Math.round(performance.now() - t), ...(r as object) };
    out.textContent += JSON.stringify(line) + "\n";
    b.dataset.result = JSON.stringify(line);
    b.dataset.state = "done";
  });
  document.querySelector("#buttons")!.append(b);
}
document.body.dataset.ready = "yes";
