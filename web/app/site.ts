import type { GetJson, Provider } from "../../cli/core/load.js";
import { PUBLIC_RPCS, type PublicRpc } from "../../cli/lib/public-rpcs.js";
import { makeRpc } from "../../cli/lib/rpc.js";

/**
 * Where the page gets its data. PublicNode answers 10,000 blocks at once but wants to know the contracts; thirdweb takes
 * any contract, 1,000 blocks at a time. The check comes from others (measured from a browser on 22 Dec 2026).
 * `quick`: one retry only, because the page has a second provider to turn to.
 */
const provider = (name: PublicRpc, window: number, contracts: number | null, lanes: number, batchLogs = false): Provider => ({ name, window, contracts, lanes, rpc: makeRpc(PUBLIC_RPCS[name], undefined, { retryCount: 1, timeout: 20_000, batchLogs }) });
export const PROVIDERS = {
  events: [provider("publicnode", 10_000, 10, 100, true), provider("thirdweb", 1_000, null, 3)],
  views: [provider("bnbchain", 1, null, 6), provider("sentio", 100, null, 6), provider("publicnode", 10_000, 10, 6)],
};
export const NAMES: Record<string, string> = { publicnode: "PublicNode", thirdweb: "thirdweb", sentio: "Sentio", bnbchain: "BNB Chain's public node" };
export const nameOf = (p: string) => NAMES[p] ?? (/^RPC_/.test(p) ? "a private archive node" : p);

export const getJson: GetJson = async (path, again) => {
  const r = await fetch(`./data/${path}`, { cache: again ? "reload" : "no-cache", signal: AbortSignal.timeout(30_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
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
  const [a, b = "", c, d = ""] = hash.replace(/^#?\/?/, "").split("/").map(decodeURIComponent);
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
