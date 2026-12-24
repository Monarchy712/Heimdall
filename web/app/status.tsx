import { useEffect, useState } from "preact/hooks";
import type { View } from "../../cli/core/load.js";
import { ago, Notice, plural, Spinner, Token, utc } from "./parts.js";
import { nameOf, to } from "./site.js";
import { treasury, update, useCell } from "./store.js";

/** One line about how fresh the result is, and a clear warning whenever it is not. Never the word PASS (ADR-010). */
export function Status({ view, also }: { view: View; also?: () => unknown }) {
  const { progress, busy } = useCell(treasury);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 20_000);
    return () => clearInterval(t);
  }, []);
  const again = () => (also?.(), void update());
  const saved = view.saved.index.asOf;
  const more = <a href={to.data(view.map.holder)}>About this data</a>;
  if (view.phase === "saved" || (busy && view.phase === "stale"))
    return (
      <Spinner>
        Saved history up to {utc(saved.timestamp)}, {ago(saved.timestamp)}. Reading what happened since{progress && progress.of > 1 ? `: ${progress.done} of ${progress.of} requests` : ""}…
      </Spinner>
    );
  if (view.phase === "stale")
    return (
      <Notice kind="bad" title="This is not up to date" live>
        <p>
          {view.stale!.text} You see the state of {utc(saved.timestamp)}, {ago(saved.timestamp)}. Someone may have more access by now, and fixes are switched off.
        </p>
        <p>
          {view.stale!.failed.map((f) => `${nameOf(f.provider)}: ${f.why}.`).join(" ")} {more}
        </p>
        <button type="button" onClick={again}>
          Try again
        </button>
      </Notice>
    );
  const c = view.check;
  const doubts = c ? Object.values(c.findings).filter((x) => x === false).length : 0;
  const silent = c ? Object.values(c.findings).filter((x) => x === null).length : 0;
  const missing = c ? c.balances.filter((b) => b.same === false) : [];
  const n = view.plan.findings.length;
  // The page's own transaction is on screen before the check knows about it.
  const later = c ? view.plan.findings.filter((f) => !(f.id in c.findings)).length : 0;
  return (
    <>
      <div class="status">
        <p>
          Up to block {view.asOf.block.toLocaleString("en-US")}, {ago(view.asOf.timestamp)}{view.own && view.own.block > view.asOf.block ? `, and your own transaction in block ${view.own.block.toLocaleString("en-US")}` : ""}.{" "}
          {c ? (n === 0 ? "There was no finding to confirm." : later ? `${nameOf(c.by)} was not asked yet about ${plural(later, "finding")}.` : doubts + silent === 0 ? `${nameOf(c.by)} confirms ${n === 1 ? "the 1 finding" : `all ${n} findings`}.` : "") : busy ? "Asking another provider about each finding…" : "No other provider could check the findings."}{" "}
          {view.fresh && view.fresh.block > saved.block ? `Events since block ${saved.block.toLocaleString("en-US")} come from ${nameOf(view.fresh.by)} alone.` : ""} {more}
        </p>
        <button type="button" class="quiet" onClick={again} disabled={busy}>
          {busy ? "Checking…" : "Check again"}
        </button>
      </div>
      {!c && !busy && (
        <Notice kind="warn" title="No other provider checked these findings" live>
          <p>They come from the event history alone, because no other provider answered. Try again before you act on them.</p>
        </Notice>
      )}
      {doubts > 0 && (
        <Notice kind="bad" title={`${nameOf(c!.by)} does not confirm ${plural(doubts, "finding")}`} live>
          <p>{doubts === 1 ? "It is" : "They are"} marked in the overview. The permission may have changed a moment ago. Check again, and do not rely on this page if it stays.</p>
        </Notice>
      )}
      {silent > 0 && (
        <Notice kind="warn" title={`${plural(silent, "finding")} could not be checked`}>
          <p>The token's contract did not answer. {silent === 1 ? "It is" : "They are"} marked in the overview.</p>
        </Notice>
      )}
      {missing.length > 0 && (
        <Notice kind="bad" title={`A payment is missing for ${missing.map((b) => b.symbol).join(", ")}`} live>
          {missing.map((b) => (
            <p key={b.token}>
              <Token address={b.token} symbol={b.symbol} view={view} />
            </p>
          ))}
          <p>The token has a newer balance than this history knows. Someone may be missing from this page. Check again in a minute.</p>
        </Notice>
      )}
    </>
  );
}
