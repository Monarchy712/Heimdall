import { CHAIN } from "./chains.js";
import { rpcUrlFromEnv } from "./env.js";
import { checkHistory, HistoryError, type HistoryCheck } from "./history.js";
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

/** The first source that holds full history, and serves open log queries if `openLogs` is asked for. */
export function healthy(checked: Checked[], openLogs = false): Source {
  const c = checked.find((x) => x.history.ok && (x.source.openLogs || !openLogs));
  if (!c) throw new HistoryError(`no configured RPC holds chain history back to block ${CHAIN.aclDeployBlock}${openLogs ? " and serves open log queries" : ""}: ${checked.map((x) => `${x.source.name}: ${x.history.checks.find((k) => !k.ok)?.detail ?? "no open log queries"}`).join("; ")}`);
  return c.source;
}

/**
 * The source to ask about old state. The one that built the tape has served the whole history before, so it goes first:
 * a gateway in front of mixed nodes can pass the history guard once and refuse the next request.
 */
export function archiveOf(checked: Checked[], builtFrom: string): Source {
  const first = checked.find((x) => x.source.name === builtFrom && x.history.ok);
  return first?.source ?? healthy(checked);
}
