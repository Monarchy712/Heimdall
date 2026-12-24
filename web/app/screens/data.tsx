import { gapsIn } from "../../../cli/core/confirm.js";
import type { View } from "../../../cli/core/load.js";
import { CHAIN } from "../../../cli/lib/chains.js";
import { ago, Copy, plural, utc } from "../parts.js";
import { nameOf, REPO, to } from "../site.js";

/** Where every statement of the other screens comes from, and what this page did not check (P5-C5). It never says PASS. */
export function DataScreen({ view }: { view: View }) {
  const { index, report } = view.saved;
  const { asOf } = index;
  const c = view.check;
  const verify = `npm run heimdall -- verify ${view.map.holder}`;
  const counted = c ? Object.values(c.findings) : [];
  const last = index.checked.at(-1);
  const gaps = gapsIn(index.checked, Number(CHAIN.aclDeployBlock), asOf.block);
  return (
    <main id="main">
      <a class="back" href={to.overview(view.map.holder)}>
        Back to the overview
      </a>
      <h1>About this data</h1>
      <p class="lead">Every line on this site is rebuilt from public blockchain events. This page says which ones, and what was checked.</p>

      <section class="part">
        <h2>Two parts</h2>
        <dl class="table">
          <dt>Saved history</dt>
          <dd>
            All {asOf.events.toLocaleString("en-US")} events of the access list, and every transfer, operator and observer event of the confidential tokens, up to block {asOf.block.toLocaleString("en-US")} ({utc(asOf.timestamp)}, {ago(asOf.timestamp)}). A job on GitHub extends it, planned twice an hour. Fewer runs start than planned.
          </dd>
          <dt>That block's hash</dt>
          <dd class="mono wrap">{asOf.blockHash}</dd>
          <dt>Fingerprint of the history</dt>
          <dd class="mono wrap">{asOf.tapeSha256}</dd>
          <dt>Fingerprint of this address's report</dt>
          <dd>
            <span class="mono wrap" data-testid="report-hash">
              {report.hashes.report}
            </span>
            <span class="small"> The command line gives the same one for the same history.</span>
          </dd>
          <dt>Events since then</dt>
          <dd>
            {view.fresh
              ? `${plural(view.fresh.logs.length, "event")} that may concern this address, up to block ${view.fresh.block.toLocaleString("en-US")}, read just now from ${nameOf(view.fresh.by)}.`
              : view.phase === "stale"
                ? "Not available right now. The result stops at the saved history."
                : "On their way."}
          </dd>
        </dl>
      </section>

      <section class="part">
        <h2>What was checked</h2>
        <ul>
          <li>
            The saved history was collected from {index.builtFrom.map(nameOf).join(" and ")}.{" "}
            {last && !gaps.length ? `Other providers returned every one of its events too, before it was published. The newest part was confirmed by ${nameOf(last.acl)} for access and ${nameOf(last.tokens)} for tokens.` : `Nobody has confirmed ${gaps.length === 1 ? "this part" : "these parts"} of it: blocks ${gaps.map(([a, b]) => `${a.toLocaleString("en-US")} to ${b.toLocaleString("en-US")}`).join(", ")}.`}
          </li>
          {c && (
            <>
              <li>
                {counted.length ? `${nameOf(c.by)} was asked about each finding at block ${c.block.toLocaleString("en-US")}. It confirmed ${counted.filter((x) => x === true).length} of ${counted.length}.` : `There is no finding to check. ${nameOf(c.by)} answered at block ${c.block.toLocaleString("en-US")}.`}
              </li>
              {c.balances.length > 0 && (
                <li>
                  The newest balance in this history is the one the token has now, for {c.balances.filter((b) => b.same).length} of {plural(c.balances.length, "token")}. So the newest payment is known there. It does not prove that no earlier one is missing.
                </li>
              )}
            </>
          )}
          {view.failed.map((f) => (
            <li key={f.provider + f.for}>
              {nameOf(f.provider)} was asked first for {f.for}, but {f.why}.
            </li>
          ))}
        </ul>
      </section>

      <section class="part">
        <h2>What was not checked here</h2>
        <ul>
          <li>The events since the saved history come from one provider. No second one confirmed them, and the first could have left something out. The next run of the data job on GitHub asks a second one.</li>
          <li>This page asks only about what it found. It does not ask about accounts it did not find.</li>
          <li>It cannot see what someone already decrypted. Decryption leaves no public trace.</li>
          <li>An operator, or an observer, on a token contract that never had a single payment appears only after the next run of the data job on GitHub.</li>
        </ul>
        <p>The full check compares every permission at many blocks, asks about accounts that never had access, and uses a second list of events. It runs on your own computer:</p>
        <p class="command">
          <code>{verify}</code> <Copy text={verify} what="the command" />
        </p>
        <p class="small">
          Its result is the only place where Heimdall says that a history is complete. <a href={REPO} target="_blank" rel="noopener noreferrer">Code and instructions</a>
        </p>
      </section>

      <Encrypted />

      <section class="part">
        <h2>Who can see that you looked</h2>
        <p>This page has no analytics and no tracker, and loads nothing from other sites but blockchain data. The host of the page (GitHub) sees which file you load, and the providers named above see which address is asked about. When you read an amount, Zama's relayer sees which wallet asks for which encrypted value. Decrypted amounts stay in this tab and are gone when you close it.</p>
      </section>
    </main>
  );
}

const ROWS: [string, string, string, string][] = [
  ["Amount of a payment", "Yes", "Both sides, the token contract, an observer of either side, and an app that moved the payment, if it kept its access. Also everyone whom one of these lets in.", "Access to a single amount: for good. Through a delegation: until it ends, and for new payments too."],
  ["Balance", "Yes", "You, the token contract and your observer, and everyone whom one of these lets in.", "For good, but each payment makes a new balance that older access does not cover, unless the permission is a standing one."],
  ["Limit of an operator", "Yes", "You, the operator and the token contract, and everyone whom one of you lets in.", "For good."],
  ["Total you disclose to an auditor", "Yes", "You, the auditor and our contract, and everyone whom one of you lets in. The payments in it stay encrypted for the auditor.", "For good."],
  ["Amount you wrap or unwrap", "No", "Everyone.", "For good."],
  ["Addresses, tokens, times, number of payments, permissions", "No", "Everyone.", "For good."],
];
export function Encrypted() {
  return (
    <section class="part">
      <h2 id="encrypted">What stays encrypted, who can decrypt it, and for how long</h2>
      <div class="scroll" role="region" aria-labelledby="encrypted" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Encrypted</th>
              <th scope="col">Who can read it</th>
              <th scope="col">For how long</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([what, enc, who, long]) => (
              <tr key={what}>
                <th scope="row">{what}</th>
                <td>{enc}</td>
                <td>{who}</td>
                <td>{long}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
