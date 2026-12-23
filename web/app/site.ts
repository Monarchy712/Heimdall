import { LoadError, type GetJson, type Provider } from "../../cli/core/load.js";
import { PUBLIC_RPCS, type PublicRpc } from "../../cli/lib/public-rpcs.js";
import { makeRpc } from "../../cli/lib/rpc.js";

/**
 * Where the page gets its data. PublicNode answers 10,000 blocks at once but wants to know the contracts; thirdweb takes
 * any contract, 1,000 blocks at a time. The check comes from others (measured from a browser on 22 Dec 2026).
 * PublicNode takes about 300 to 400 questions in a minute from one visitor, and every refusal takes 3 seconds. One view
 * asks about 45 for each 10,000 blocks since the saved history: 135 after 3 hours, 300 after 7 hours, both without a
 * refusal, but 530 after 14 hours were too many (23 Dec 2026). After a refusal everything waits together and is asked once
 * more, and then thirdweb is asked.
 * OnFinality is for the visitor whose address has used up the other two, for example behind a shared connection: 10,000
 * blocks from any contract, but only one question a second and 300 a day (its own headers, 23 Dec 2026).
 */
const provider = (name: PublicRpc, window: number, contracts: number | null, lanes: number, rest?: number, perSecond?: number): Provider => ({ name, window, contracts, lanes, ...(rest ? { rest } : {}), rpc: makeRpc(PUBLIC_RPCS[name], undefined, { retryCount: rest ? 0 : 1, timeout: 20_000, batchLogs: !!rest, ...(perSecond ? { perSecond } : {}) }) });
export const PROVIDERS = {
  events: [provider("publicnode", 10_000, 10, 100, 6_000), provider("thirdweb", 1_000, null, 3), provider("onfinality", 10_000, null, 1, undefined, 1)],
  views: [provider("bnbchain", 1, null, 6), provider("sentio", 100, null, 8), provider("publicnode", 10_000, 10, 6)],
};
/** Who can give a second opinion on events: whoever did not supply the first one (P6-A2). */
export const SECOND = [...PROVIDERS.events, PROVIDERS.views[1]!];
export const NAMES: Record<string, string> = { publicnode: "PublicNode", thirdweb: "thirdweb", sentio: "Sentio", bnbchain: "BNB Chain's public node", onfinality: "OnFinality" };
export const nameOf = (p: string) => NAMES[p] ?? (/^RPC_/.test(p) ? "a private archive node" : p);

const OLD_BROWSER = "This browser cannot unpack the saved history, so nothing is shown. Use Chrome 80, Edge 80, Safari 16.4 or Firefox 113, or a newer one.";
export const getJson: GetJson = async (path, again) => {
  if (path.endsWith(".gz") && typeof DecompressionStream !== "function") throw new LoadError("old browser", OLD_BROWSER);
  const r = await fetch(`./data/${path}`, { cache: again ? "reload" : "no-cache", signal: AbortSignal.timeout(30_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (!path.endsWith(".gz") || !r.body) return r.json();
  // A server or a proxy may have unpacked it on the way. A gzip file starts with these two bytes, and JSON never does.
  const b = new Uint8Array(await r.arrayBuffer());
  const packed = b[0] === 0x1f && b[1] === 0x8b;
  return new Response(packed ? new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip")) : b).json();
};

export const EXPLORER = "https://testnet.bscscan.com";
export const REPO = "https://github.com/Monarchy712/Heimdall";
export const DEMO = "0xb00c0f7a9ceef24c0bace8f1c13b472dab59ace9";

/** The address bar holds public data only: addresses, transaction hashes and finding numbers. Never an amount. */
export type Route =
  | { page: "start" }
  | { page: "overview" | "payments" | "disclose" | "data"; address: string }
  | { page: "finding"; address: string; id: string }
  | { page: "total"; contract: string; id: string }
  | { page: "practice" }
  | { page: "unknown" };
export function parseRoute(hash: string): Route {
  let parts: string[];
  try {
    parts = hash.replace(/^#?\/?/, "").split("/").map(decodeURIComponent);
  } catch {
    return { page: "unknown" }; // a broken percent sign
  }
  const [a, b = "", c, d = ""] = parts;
  if (!a) return { page: "start" };
  if (a === "practice") return { page: "practice" };
  if (a === "total") return { page: "total", contract: b, id: c ?? "" };
  if (a !== "a") return { page: "unknown" };
  if (!c) return { page: "overview", address: b };
  if (c === "finding") return { page: "finding", address: b, id: d };
  if (c === "payments" || c === "disclose" || c === "data") return { page: c, address: b };
  return { page: "unknown" };
}
export const to = {
  start: "#/",
  practice: "#/practice",
  overview: (a: string) => `#/a/${a}`,
  finding: (a: string, id: string) => `#/a/${a}/finding/${id}`,
  payments: (a: string) => `#/a/${a}/payments`,
  disclose: (a: string) => `#/a/${a}/disclose`,
  data: (a: string) => `#/a/${a}/data`,
  total: (c: string, id: string | bigint) => `#/total/${c}/${id}`,
};
