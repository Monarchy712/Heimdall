/** P1 spike: decode every cached ACL event and summarise it. Fails on an unknown event or out-of-order log. */
import { ACL_CACHE, readScan } from "../commands/acl-scan.js";
import { decodeAclLog } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import { writeJson } from "../lib/files.js";

const to = BigInt(process.argv[2] ?? 0);
const events: Record<string, number> = {};
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const callers = new Map<string, number>();
const accounts = new Set<string>();
const handles = new Set<string>();
const delegates = new Map<string, Set<string>>();
let [last, wildcard, tokenDelegations, dup] = [[0, 0, 0] as number[], 0, 0, 0];
const seen = new Set<string>();
for (const l of readScan(ACL_CACHE, CHAIN.aclDeployBlock, to)) {
  const pos = [l[0], l[1], l[2]];
  const i = pos.findIndex((x, k) => x !== last[k]);
  if (i === -1 || (pos[i] as number) < (last[i] as number)) throw new Error(`log out of order at ${pos}`);
  last = pos;
  const id = `${l[0]}-${l[2]}`;
  if (seen.has(id)) dup++;
  seen.add(id);
  const e = decodeAclLog({ topics: l[4], data: l[5] });
  events[e.eventName] = (events[e.eventName] ?? 0) + 1;
  if (e.eventName === "Allowed") {
    bump(callers, e.args.caller);
    accounts.add(e.args.account);
    handles.add(e.args.handle);
  } else if (e.eventName === "DelegatedForUserDecryption") {
    if (e.args.contractAddress === WILDCARD) wildcard++;
    if (e.args.delegator.toLowerCase() === CHAIN.cUSDCMock.toLowerCase()) tokenDelegations++;
    if (!delegates.has(e.args.delegate)) delegates.set(e.args.delegate, new Set());
    delegates.get(e.args.delegate)?.add(e.args.delegator);
  }
}
const top = <T>(m: Map<string, T>, f: (v: T) => number, n = 5) => [...m].map(([k, v]) => [k, f(v)] as const).sort((x, y) => y[1] - x[1]).slice(0, n);
const r = { fromBlock: CHAIN.aclDeployBlock, toBlock: to, events, duplicates: dup, allowed: { callers: callers.size, accounts: accounts.size, handles: handles.size, topCallers: top(callers, (v) => v) }, delegations: { wildcard, byCUSDCMock: tokenDelegations, delegates: delegates.size, topDelegatesByDelegators: top(delegates, (v) => v.size) } };
writeJson("reports/p1-acl-history.json", r);
console.log(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1));
