/**
 * P1-T3 spike: does the caller-filtered search find the same grants as the full ACL history, and at what cost?
 *   npx tsx cli/spikes/filtered-scan.ts pick  <from> <to>            list active holders in the cached full scan
 *   npx tsx cli/spikes/filtered-scan.ts run   <from> <to> <holder>   search over RPC, compare with the full scan
 */
import { pad, type Address } from "viem";
import { readWindows } from "../lib/windows.js";

const WINDOW = 10_000n;
import { decodeAclLog, decodeTokenLog, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { loadDotEnv, rpcUrlFromEnv } from "../lib/env.js";
import { fetchLogsAdaptive, newFetcherState } from "../lib/logs.js";
import { makeRpc, type Hex, type LogFilter, type RawLog } from "../lib/rpc.js";

const [mode, a, b, who] = process.argv.slice(2);
const from = BigInt(a ?? 0);
const to = BigInt(b ?? 0);
const lc = (x: string) => x.toLowerCase();

/** Cached ACL events inside [from, to]. Windows start on the scan's own grid. */
function* cached() {
  const start = CHAIN.aclDeployBlock + ((from - CHAIN.aclDeployBlock) / WINDOW) * WINDOW;
  for (let f: bigint = start; f <= to; f += WINDOW)
    for (const l of readWindows(".cache/rpc1", "acl", f, f + WINDOW - 1n, WINDOW)) if (BigInt(l[0]) >= from && BigInt(l[0]) <= to) yield decodeAclLog({ topics: l[5], data: l[6] });
}

if (mode === "pick") {
  const n = new Map<string, Set<string>>();
  const delegators = new Set<string>();
  for (const e of cached()) {
    if (e.eventName === "Allowed" && lc(e.args.caller) === lc(CHAIN.cUSDCMock)) {
      const k = lc(e.args.account);
      if (!n.has(k)) n.set(k, new Set());
      n.get(k)?.add(e.args.handle);
    } else if (e.eventName === "DelegatedForUserDecryption") delegators.add(lc(e.args.delegator));
  }
  const rows = [...n].map(([k, v]) => ({ account: k, handles: v.size, delegator: delegators.has(k) })).sort((x, y) => y.handles - x.handles);
  console.log(JSON.stringify({ accounts: rows.length, top: rows.slice(0, 12), withDelegation: rows.filter((r) => r.delegator).slice(0, 8) }, null, 1));
} else if (mode === "run" && who) {
  loadDotEnv();
  const rpc = makeRpc(rpcUrlFromEnv());
  const holder = lc(who) as Address;
  const st = newFetcherState();
  st.maxRange = WINDOW;
  const t0 = Date.now();
  const passes: { pass: string; calls: number; logs: number }[] = [];
  const scan = async (pass: string, filters: LogFilter[]): Promise<RawLog[]> => {
    const before = st.calls;
    const jobs: [LogFilter, bigint, bigint][] = [];
    for (const f of filters) for (let x = from; x <= to; x += WINDOW) jobs.push([f, x, x + WINDOW - 1n > to ? to : x + WINDOW - 1n]);
    const out: RawLog[] = [];
    let i = 0;
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let j = jobs[i++]; j; j = jobs[i++]) out.push(...(await fetchLogsAdaptive(rpc, j[0], j[1], j[2], st, { maxRetries: 8 })).logs);
      }),
    );
    passes.push({ pass, calls: st.calls - before, logs: out.length });
    return out;
  };
  const acl = CHAIN.acl;
  const topic = (x: string) => pad(x as Hex);
  const handles = new Set<string>();

  const [transfers, mine] = [
    await scan("token transfers from or to the holder", [
      { address: CHAIN.cUSDCMock, topics: [[TOPIC.TRANSFER_V1, TOPIC.TRANSFER_V2], topic(holder)] },
      { address: CHAIN.cUSDCMock, topics: [[TOPIC.TRANSFER_V1, TOPIC.TRANSFER_V2], null, topic(holder)] },
    ]),
    await scan("grants to the holder", [{ address: acl, topics: [TOPIC.ALLOWED, null, topic(holder)] }]),
  ];
  for (const l of transfers) {
    const e = decodeTokenLog(l);
    if (e?.kind === "transfer") handles.add(e.amount);
  }
  for (const l of mine) {
    const e = decodeAclLog(l);
    if (e.eventName === "Allowed") handles.add(e.args.handle);
  }

  // Follow the grants: filter on caller, keep only the holder's handles, add every account found, repeat.
  const known = new Set<string>([holder, lc(CHAIN.cUSDCMock)]);
  const grants = new Set<string>();
  let frontier = [...known];
  for (let round = 1; frontier.length; round++) {
    const found = new Set<string>();
    for (const l of await scan(`grants made by ${frontier.length} account(s), round ${round}`, [{ address: acl, topics: [TOPIC.ALLOWED, frontier.map(topic)] }])) {
      const e = decodeAclLog(l);
      if (e.eventName !== "Allowed" || !handles.has(e.args.handle)) continue;
      grants.add(`${e.args.handle}|${lc(e.args.account)}`);
      if (!known.has(lc(e.args.account))) found.add(lc(e.args.account));
    }
    frontier = [...found];
    for (const f of found) known.add(f);
  }
  const delegations = await scan("delegations made by every reader", [{ address: acl, topics: [[TOPIC.DELEGATED, TOPIC.REVOKED], [...known].map(topic)] }]);
  const seconds = Math.round((Date.now() - t0) / 1000);

  // Ground truth: every grant on those handles in the full history, whoever made it.
  const truth = new Set<string>();
  let truthDelegations = 0;
  for (const e of cached()) {
    if (e.eventName === "Allowed" && handles.has(e.args.handle)) truth.add(`${e.args.handle}|${lc(e.args.account)}`);
    if ((e.eventName === "DelegatedForUserDecryption" || e.eventName === "RevokedDelegationForUserDecryption") && known.has(lc(e.args.delegator))) truthDelegations++;
  }
  const missed = [...truth].filter((g) => !grants.has(g));
  const extra = [...grants].filter((g) => !truth.has(g));
  console.log(
    JSON.stringify(
      { holder, from: String(from), to: String(to), handles: handles.size, readers: known.size, grantsFound: grants.size, grantsInFullHistory: truth.size, missed: missed.length, extra: extra.length, delegationsFound: delegations.length, delegationsInFullHistory: truthDelegations, passes, calls: st.calls, retries: st.failures, seconds, firstMissed: missed.slice(0, 5) },
      null,
      1,
    ),
  );
}
