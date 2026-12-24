import type { ComponentChildren } from "preact";
import type { Finding } from "../../../cli/core/fix.js";
import type { View } from "../../../cli/core/load.js";
import { headlineOf, overview, type Row } from "../../../cli/core/overview.js";
import { Address, Notice, plural, Token, TokenAddress } from "../parts.js";
import { nameOf, to } from "../site.js";
import { Status } from "../status.js";

/** What another provider said about a finding, in words. Nothing is shown before it answered. */
export function Checked({ f, view }: { f: Finding; view: View }) {
  if (!view.check) return null;
  const agrees = view.check.findings[f.id];
  if (agrees === true) return null; // said once for all of them, in the status line
  return <span class="tag strong">{agrees === false ? `${nameOf(view.check.by)} does not confirm this` : agrees === null ? "the contract did not answer" : "not checked yet"}</span>;
}

/** The token that a permission is about, with its address: another contract can call itself the same. */
export function About({ f, view }: { f: Finding; view: View }) {
  const a = f.ask[0];
  if (a?.type !== "operator" && a?.type !== "observer") return null;
  return (
    <span class="token small">
      Token contract: <TokenAddress address={a.token} view={view} />
    </span>
  );
}

function Line({ r, view }: { r: Row; view: View }) {
  const many = r.findings.length > 1;
  return (
    <li class="row">
      <div class="who">{r.account === "everyone" ? <b>Everyone</b> : <Address a={r.account} view={view} />}</div>
      <div class="can">
        {r.findings.map((f) => (
          <p key={f.id}>
            {many && <span aria-hidden="true">· </span>}
            Can {f.short}. <About f={f} view={view} /> <Checked f={f} view={view} />
          </p>
        ))}
        {r.alsoPast && <p class="small">It also keeps past access for good. Ending the permission does not change that.</p>}
      </div>
      <div class="act">
        {r.findings.map((f) => (
          <a key={f.id} class={f.call ? "button end" : "button plain"} href={to.finding(view.map.holder, f.id)} aria-label={`${f.call ? "Review and end" : "Details"}: ${r.account} can ${f.short}`}>
            {f.call ? "Review and end" : "Details"}
          </a>
        ))}
      </div>
    </li>
  );
}
function Group({ title, note, rows, view, none }: { title: string; note: ComponentChildren; rows: Row[]; view: View; none: string }) {
  return (
    <section class="group">
      <header>
        <h2>{title}</h2>
        <p class="small">{note}</p>
      </header>
      {rows.length ? (
        <ul>
          {rows.map((r) => (
            <Line key={r.account} r={r} view={view} />
          ))}
        </ul>
      ) : (
        <p class="none">{none}</p>
      )}
    </section>
  );
}

export function Overview({ view }: { view: View }) {
  const o = overview(view.map, view.plan);
  const s = view.map.summary;
  const { totalsDisclosed: t, sharedValues: shared, publicValues } = s;
  const isPublic = publicValues.amounts + publicValues.balances + publicValues.appValues > 0;
  const isContract = view.meta.contracts.includes(view.saved.holder);
  const head = headlineOf(o, view.phase);
  return (
    <main id="main">
      <h1 class={o.canEnd ? "headline act-now" : "headline"}>
        {head.text}
        {head.note && <span class="as-of"> {head.note}</span>}
      </h1>
      {o.detail && <p class="lead">{o.detail}</p>}
      <Status view={view} />
      {isContract && (
        <Notice kind="info" title="This address is a contract">
          <p>If it is your multisig or vault, open a permission and copy the call. A normal wallet cannot send it.</p>
        </Notice>
      )}
      {s.mayBeOlder > 0 && (
        <Notice kind="warn" title={`${plural(s.mayBeOlder, "value")} may have earlier readers`}>
          <p>{s.mayBeOlder === 1 ? "It" : "They"} reached this address after the saved history ends, but may be older than that. Whoever could read {s.mayBeOlder === 1 ? "it" : "them"} before appears after the next refresh.</p>
        </Notice>
      )}

      <Group title="Can move your tokens" note="An operator can transfer tokens out of this address, up to its limit if it has one." rows={o.move} view={view} none="Nobody else, as far as this history shows." />
      {o.moveLater.length > 0 && <Group title="Can move tokens you receive later" note="You hold none of these tokens yet." rows={o.moveLater} view={view} none="" />}
      <Group title="Can read your new payments" note="Standing permissions. They cover payments that have not happened yet." rows={o.readNew} view={view} none="Nobody, as far as this history shows." />
      <Group title="Can read only past amounts" note="A permanent record, not an open task. Access to a single amount can never be taken back." rows={o.readPast} view={view} none="Nobody, among the amounts known to be yours." />

      <section class="group">
        <header>
          <h2>Also good to know</h2>
        </header>
        <ul class="facts">
          {isPublic && o.everyone && (
            <li>
              <b>Public:</b> everyone can {o.everyone.short}. <a href={to.finding(view.map.holder, o.everyone.id)}>Which ones</a>
            </li>
          )}
          <li>
            <b>Totals you disclosed:</b> {t.totals ? `${plural(t.totals, "total")} to ${plural(t.auditors.length, "auditor")}. An auditor sees the total, not the payments in it.` : "none."}
          </li>
          {shared.values > 0 && (
            <li>
              <b>Values that may belong to others:</b> this address can read {plural(shared.values, "value")} that {shared.selfGranted === shared.values ? "it gave itself access to" : `${plural(shared.apps.length, "app")} gave to someone else first`}. We cannot tell whose {shared.values === 1 ? "it is" : "they are"}, so {shared.values === 1 ? "it is" : "they are"} not counted above.
            </li>
          )}
          {o.expected > 0 && (
            <li>
              <b>Normal access:</b> {plural(o.expected, "account")} can read an amount because {o.expected === 1 ? "it was" : "they were"} part of the payment: the token itself, the other side, or the app that made the value.
            </li>
          )}
          <li>
            <b>What nobody can rule out:</b> an app you used, or the other side of a payment, can still share an amount with someone else later. Check again from time to time.
          </li>
        </ul>
      </section>
      {view.map.tokens.length > 0 && (
        <section class="group">
          <header>
            <h2>Tokens</h2>
            <p class="small">Any contract can call itself by a known name. The address is what counts.</p>
          </header>
          <ul class="tokens">
            {view.map.tokens.map((x) => (
              <li key={x.token}>
                <Token address={x.token} symbol={x.symbol} view={view} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
