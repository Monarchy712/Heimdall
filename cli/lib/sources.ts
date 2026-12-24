import { CHAIN } from "./chains.js";
import { rpcUrlFromEnv } from "./env.js";
import { checkHistory, HistoryError, type HistoryCheck } from "./history.js";
import { PUBLIC_RPCS } from "./public-rpcs.js";
import { makeRpc, type Rpc } from "./rpc.js";

/** An RPC endpoint. Configured ones are named by their environment variable; their URL never leaves makeRpc. */
export interface Source {
  name: string;
  rpc: Rpc;
  /** blocks per eth_getLogs call that this provider serves */
  window: bigint;
  /** where its downloaded windows are kept, apart from every other source's */
  cache: string;
  /** false if the provider refuses log queries that do not name a contract, which the token stream needs */
  openLogs: boolean;
  concurrency: number;
  /** access checks per call, where the provider's gas limit for eth_call is lower than usual */
  maxPairs?: number;
}

const CONFIGURED = [
  { name: "RPC_BSC_TESTNET", window: 10_000n, cache: ".cache/rpc1", openLogs: false, concurrency: 6 },
  { name: "RPC_BSC_TESTNET_2", window: 50_000n, cache: ".cache/rpc2", openLogs: true, concurrency: 6 },
];

/** Every RPC set in the environment. Call loadDotEnv first. */
export function sources(): Source[] {
  const out: Source[] = [];
  for (const k of CONFIGURED) if (process.env[k.name]) out.push({ ...k, rpc: makeRpc(rpcUrlFromEnv(k.name)) });
  if (!out.length) rpcUrlFromEnv(CHAIN.rpcEnv); // throws the usual usage error
  return out;
}

export interface Checked {
  source: Source;
  history: HistoryCheck;
}

/** Run the history guard on every source. */
export const checkSources = (all: Source[]): Promise<Checked[]> =>
  Promise.all(all.map(async (source) => ({ source, history: await checkHistory(source.rpc, CHAIN.acl, CHAIN.aclDeployBlock) })));

/**
 * Are these two names one endpoint? A variable in .env can hold a public URL, or two variables the same one. Whoever built
 * the history must not confirm it under another name (P7-F).
 */
export function sameProvider(a: string, b: string): boolean {
  const host = (name: string) => {
    try {
      return new URL(process.env[name] ?? PUBLIC_RPCS[name as keyof typeof PUBLIC_RPCS]).host.toLowerCase();
    } catch {
      return null;
    }
  };
  return a === b || (host(a) !== null && host(a) === host(b));
}
/** The first source that holds full history, and serves open log queries if `openLogs` is asked for. */
export function healthy(checked: Checked[], openLogs = false): Source {
  const c = checked.find((x) => x.history.ok && (x.source.openLogs || !openLogs));
  if (!c) throw new HistoryError(`no configured RPC holds chain history back to block ${CHAIN.aclDeployBlock}${openLogs ? " and serves open log queries" : ""}: ${checked.map((x) => `${x.source.name}: ${x.history.checks.find((k) => !k.ok)?.detail ?? "answers only log questions that name a contract. One that answers the others belongs in RPC_BSC_TESTNET_2"}`).join("; ") || "none is set"}`);
  return c.source;
}

/**
 * Keyless public endpoints from other companies, which answered questions about blocks as old as the ACL itself on
 * 22 Dec 2026 (ADR-012). They serve state and receipts, not long log ranges, so they never build a tape. These URLs are
 * public and hold no key. Each must pass the history guard again before it is used.
 */
const PUBLIC = [
  { name: "sentio", url: PUBLIC_RPCS.sentio, maxPairs: 2_000, cache: ".cache/sentio" },
  { name: "thirdweb", url: PUBLIC_RPCS.thirdweb, maxPairs: 8_000, cache: ".cache/thirdweb" },
];
/**
 * The data job runs without a key (P5-B3). Measured on 22 Dec 2026: thirdweb serves 1,000 blocks from any contract,
 * PublicNode 10,000 from named contracts, Sentio 100 from any contract. So one collects, and the other two check it.
 * thirdweb allows only so many requests a day, and already the first published run went on without it (its index.json names
 * Sentio as the builder). So a day without thirdweb is normal, and one more provider can be missing then, except Sentio:
 * OnFinality confirms, or PublicNode if OnFinality has no requests left either (P7-A). OnFinality serves 10,000 blocks from
 * any contract, about one question a second and 300 a day, so it is asked only if thirdweb or Sentio cannot answer.
 */
/** The job itself asks again, up to 8 times. A provider that takes questions and never answers must not use up the run (P6-C5). */
export const JOB_RPC = { timeout: 20_000, retryCount: 1 };
const keyless = (name: "thirdweb" | "publicnode" | "sentio" | "onfinality", window: bigint, concurrency: number, cache: string, more: { logsPerSecond?: number; perSecond?: number } = {}): Source => ({ name, window, concurrency, cache, openLogs: name !== "publicnode", rpc: makeRpc(PUBLIC_RPCS[name], undefined, { ...JOB_RPC, ...more }) });
export function jobSources(cache: string) {
  const sentio = keyless("sentio", 100n, 8, `${cache}/sentio`);
  const thirdweb = keyless("thirdweb", 1_000n, 4, `${cache}/thirdweb`);
  // It takes about 100 questions in 10 seconds, and 7 a second for 45 seconds without a refusal (measured on 23 Dec 2026).
  // As the one who confirms the tokens it gets about a thousand, ten named contracts each.
  const publicnode = keyless("publicnode", 10_000n, 4, `${cache}/publicnode`, { logsPerSecond: 7 });
  const onfinality = keyless("onfinality", 10_000n, 1, `${cache}/onfinality`, { perSecond: 1 });
  return [
    { builder: thirdweb, acl: [publicnode, sentio], tokens: sentio },
    { builder: sentio, acl: [publicnode, onfinality], tokens: onfinality },
    { builder: sentio, acl: [publicnode, thirdweb], tokens: publicnode },
    { builder: thirdweb, acl: [publicnode, onfinality], tokens: onfinality },
    { builder: thirdweb, acl: [publicnode], tokens: publicnode },
  ];
}

export const publicSources = (): Source[] => PUBLIC.map(({ url, ...k }) => ({ ...k, window: 1_000n, openLogs: false, concurrency: 4, rpc: makeRpc(url) }));
