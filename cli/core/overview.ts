import type { Addr } from "./events.js";
import { values, type Exposure, type Kind } from "./exposure.js";
import type { Finding, Plan } from "./fix.js";

/**
 * The first screen of the web app: the findings of the plan, grouped by what a treasurer asks. It adds no rule of its own.
 * An account with a standing permission is never listed under "only past amounts", whatever else it can read.
 */
export interface Row {
  account: Addr | "everyone";
  kind: Kind | "everyone";
  findings: Finding[];
  /** single values that this account also keeps for good, next to a standing permission */
  alsoPast: Finding | null;
  canEnd: number;
}
export interface Overview {
  /** permissions the holder can end with one transaction each */
  canEnd: number;
  headline: string;
  detail: string;
  move: Row[];
  moveLater: Row[];
  readNew: Row[];
  readPast: Row[];
  everyone: Finding | null;
  /** accounts with access that comes with using the token or the app */
  expected: number;
}
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export function overview(e: Exposure, plan: Plan): Overview {
  const rows = (can: Finding["can"]) => {
    const by = new Map<string, Row>();
    for (const f of plan.findings) {
      if (f.can !== can || f.account === "everyone") continue;
      const r = by.get(f.account) ?? { account: f.account, kind: f.kind, findings: [], alsoPast: null, canEnd: 0 };
      r.findings.push(f);
      if (f.call) r.canEnd++;
      by.set(f.account, r);
    }
    return [...by.values()].sort((a, b) => b.canEnd - a.canEnd);
  };
  const past = rows("read past");
  const readNew = rows("read new").map((r) => ({ ...r, alsoPast: past.find((p) => p.account === r.account)?.findings[0] ?? null }));
  const readPast = past.filter((p) => !readNew.some((r) => r.account === p.account));
  const canEnd = plan.counts["you can end this"];
  const others = plan.counts["only someone else can"];
  const left = [others ? `${plural(others, "permission")} only someone else can end` : "", readPast.length ? `${plural(readPast.length, "account keeps", "accounts keep")} past amounts for good` : ""].filter(Boolean);
  const [move, moveLater] = [rows("move"), rows("move later")];
  const everyone = plan.findings.find((f) => f.account === "everyone") ?? null;
  const nobody = !move.length && !moveLater.length && !readNew.length && !readPast.length;
  return {
    canEnd,
    headline: canEnd ? `${plural(canEnd, "permission")} you can end now` : nobody ? "Nothing for you to end" : "Nothing left for you to end",
    detail: left.length ? `${left.join(", and ")}.` : "",
    move,
    moveLater,
    readNew,
    readPast,
    everyone,
    expected: e.summary.expectedAccounts,
  };
}
export { values };

/** The headline, as strong as the data behind it: nobody is told "nothing" while the newest events are still missing. */
export function headlineOf(o: Overview, phase: "saved" | "current" | "stale"): { text: string; note: string | null } {
  if (phase === "current") return { text: o.headline, note: null };
  if (o.canEnd) return { text: o.headline, note: "as of the saved history" };
  return { text: "Nothing found so far", note: phase === "stale" ? "in the saved history, and newer events are missing" : "in the saved history" };
}
