import type { Exposure } from "./exposure.js";
import { low, type Addr } from "./events.js";
import type { Hex } from "../lib/rpc.js";

/** One exposure that we made on purpose, and the finding that `scan` must report for it. */
export interface Planted {
  what: string;
  account: Addr;
  finding: string;
  tx: Hex;
}
export interface Finding {
  account: Addr;
  finding: string;
  text: string;
}

/** Everything in a report that asks for a look, as one flat list. */
export function findings(e: Exposure): Finding[] {
  const f = (account: string, finding: string, text: string): Finding => ({ account: low(account), finding, text });
  return [
    ...e.canMove.map((m) => f(m.account, `operator on ${m.token}, ${m.limit ? "with a limit" : m.until === "no expiry" ? "no expiry" : "with an expiry"}`, m.reason)),
    ...e.delegates.map((d) => f(d.account, `delegate for ${d.scope}`, d.reason)),
    ...e.tokenLevelReaders.flatMap((t) => t.readers.map((d) => f(d.account, `token-level reader on ${t.symbol}`, d.reason))),
    ...e.delegatesOfOthers.map((d) => f(d.account, "delegate of another reader", d.reason)),
    ...e.permanentAccess.filter((r) => r.level === "REVIEW").flatMap((r) => r.reasons.map((x) => f(r.account, `permanent access, ${x.code}`, x.text))),
    ...e.public.reasons.map((p) => f(e.holder, `public, ${p.count}`, p.text)),
  ];
}

/** Which planted exposures the scan found, which it missed, and what it found that nobody planted. */
export function compare(planted: readonly Planted[], e: Exposure) {
  const all = findings(e);
  const same = (p: Planted) => (x: Finding) => x.account === low(p.account) && x.finding === p.finding;
  return {
    found: planted.flatMap((p) => all.filter(same(p)).map((x) => ({ ...p, says: x.text }))),
    missing: planted.filter((p) => !all.some(same(p))),
    unexplained: all.filter((x) => !planted.some((p) => same(p)(x))),
  };
}
