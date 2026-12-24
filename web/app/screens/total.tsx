import { useEffect, useState } from "preact/hooks";
import { MINTS, type Disclosure } from "../../../cli/core/disclosure.js";
import { low } from "../../../cli/core/events.js";
import type { View } from "../../../cli/core/load.js";
import { paymentsOf } from "../../../cli/core/payments.js";
import { checkTotal, findTotal, knownContract, type Disclosures, type TotalCheck } from "../../../cli/core/total.js";
import { CHAIN } from "../../../cli/lib/chains.js";
import { ConnectButtons } from "../connect.js";
import { loadTotals, totals } from "../disclose.js";
import { NeedNetwork } from "../fix-panel.js";
import { Address, DemoLine, Notice, plural, Spinner, Token, Tx } from "../parts.js";
import { nameOf, PROVIDERS, SECOND, to } from "../site.js";
import { Status } from "../status.js";
import { open, treasury, useCell } from "../store.js";
import { wallet } from "../wallet.js";
import { When } from "../when.js";
import { Amount, PaymentRow } from "./payments.js";

/** What an auditor sees from a link (P5-E4). The link holds a contract and a number, and nothing in it is trusted. */
export function Total({ contract, id }: { contract: string; id: string }) {
  const list = useCell(totals);
  const known = knownContract(contract);
  useEffect(() => void (known && loadTotals()), [known]);
  if (!known)
    return (
      <main id="main">
        <h1>Do not trust this link</h1>
        <Notice kind="bad" title="It names a contract that Heimdall does not know" live>
          <p>Anyone can put up a contract that shows any total. We only show totals of the disclosure contracts we published ourselves:</p>
          <ul>
            {CHAIN.disclosureContracts.map((c) => (
              <li key={c}>
                <Address a={c} full copy={false} />
              </li>
            ))}
          </ul>
        </Notice>
      </main>
    );
  const d = list.list && findTotal(list.list, known, id);
  if (!d)
    return (
      <main id="main">
        {list.list || list.error ? (
          <>
            <h1>{list.error ? "Nothing can be shown" : list.list!.current ? "There is no such total" : "We cannot find this total right now"}</h1>
            <Notice kind={list.list && !list.list.current ? "warn" : "bad"} title={list.error ?? `The contract has no total ${/^\d{1,20}$/.test(id) ? `number ${id}` : "with the number in this link"} up to block ${list.list!.block.toLocaleString("en-US")}.`} live>
              {list.list && !list.list.current && <p>The newest events are missing right now, because no provider answered. The total may be in them.</p>}
            </Notice>
            <button type="button" onClick={() => loadTotals(true)} disabled={list.busy}>
              {list.busy ? "Looking…" : "Look again"}
            </button>
          </>
        ) : (
          <>
            <h1 class="hidden">Loading</h1>
            <Spinner>Looking for this total…</Spinner>
          </>
        )}
      </main>
    );
  // By its number: what was found out about one total is never on the page of another one.
  return <Found key={`${d.contract}/${d.id}`} d={d} all={list.list!} />;
}

function Found({ d, all }: { d: Disclosure; all: Disclosures }) {
  const t = useCell(treasury);
  useEffect(() => void open(d.holder), [d.holder]);
  const view = low(t.address || "0x") === d.holder ? t.view : null;
  const [check, set] = useState<{ of: View; result: TotalCheck | null | "failed" } | null>(null);
  useEffect(() => {
    if (!view || view.phase === "saved" || t.busy) return;
    let gone = false;
    const show = (result: TotalCheck | null) => void (!gone && set({ of: view, result }));
    checkTotal(d, all, view, { views: PROVIDERS.views, second: SECOND }, show).then(
      show,
      () => !gone && set({ of: view, result: "failed" }),
    );
    return () => void (gone = true);
  }, [view, d, t.busy]);
  const c = check?.result ?? null;
  const done = !!check && check.of === view && !!view && view.phase !== "saved" && !t.busy;
  const symbol = view?.meta.tokens[d.token]?.symbol || d.token;
  const decimals = view?.meta.tokens[d.token]?.decimals ?? null;
  const side = d.direction === "in" ? "received by" : "sent by";
  return (
    <>
      <DemoLine holder={d.holder} />
    <main id="main" class="total">
      <h1>{plural(d.amounts.length, "payment")}, one total</h1>
      <p class="lead">
        {d.direction === "in" ? "Received" : "Sent"} by <Address a={d.holder} view={view} copy={false} />, {d.total ? "shown to the auditor" : "meant for the auditor"} <Address a={d.auditor} view={view} copy={false} />.
      </p>
      {t.error && view === null && low(t.address || "0x") === d.holder ? (
        <Notice kind="bad" title={t.error.text} live>
          <p>So this page cannot tell whether the total is complete.</p>
        </Notice>
      ) : !done || !c || c === "failed" ? (
        !done ? (
          <Spinner>Comparing the total with every payment of this treasury…</Spinner>
        ) : (
          <Notice kind="bad" title="NOT CHECKED: we cannot tell whether this total is complete" live>
            <p>{c === "failed" ? "No provider answered a question that this check needs." : "This page does not have every payment of this treasury right now."} Try again in a minute.</p>
          </Notice>
        )
      ) : (
        <Verdict c={c} d={d} side={side} symbol={symbol} />
      )}
      {done && c && c !== "failed" && (c.contract === null ? (
        <Notice kind="warn" title="The contract itself was not asked">
          <p>No second provider answered, so this rests on the event history alone.</p>
        </Notice>
      ) : !c.contract.genuine || !c.contract.same ? (
        <Notice kind="bad" title="Do not rely on this total" live>
          <p>{nameOf(c.contract.by)} gives {c.contract.genuine ? "other facts about this total" : "other code for this contract"} than the event history. Look again in a minute, and do not rely on it if this stays.</p>
        </Notice>
      ) : null)}

      <section class="part reader" aria-label="The total">
        <h2>The total</h2>
        {!d.total ? (
          <p>{d.cancelled ? "The holder cancelled it. The auditor got nothing, and never will from this one." : "The holder has not finished it, so the auditor cannot read anything yet."}</p>
        ) : (
          <Reader d={d} symbol={symbol} decimals={decimals} />
        )}
      </section>
      <section class="part">
        <h2>About it</h2>
        <dl class="table">
          <dt>Holder</dt>
          <dd>
            <Address a={d.holder} view={view} full />
          </dd>
          <dt>Auditor</dt>
          <dd>
            <Address a={d.auditor} view={view} full />
          </dd>
          <dt>Label, written by the holder</dt>
          <dd>{d.label || "none"}</dd>
          <dt>Token</dt>
          <dd>
            <Token address={d.token} symbol={symbol} view={view} />
          </dd>
          <dt>Period</dt>
          <dd>
            <When block={d.firstBlock} /> to <When block={d.lastBlock} />
          </dd>
          <dt>Blocks</dt>
          <dd>
            {d.firstBlock.toLocaleString("en-US")} to {d.lastBlock.toLocaleString("en-US")}
          </dd>
          <dt>Made in</dt>
          <dd>
            <Tx hash={(d.closed ?? d.opened).tx} /> in block {(d.closed ?? d.opened).block.toLocaleString("en-US")}
          </dd>
          <dt>Contract</dt>
          <dd>
            <Address a={d.contract} full copy={false} />
          </dd>
        </dl>
        <p class="small">Anyone can make a total of their own payments. Compare the whole address of the holder with the one you were given another way.</p>
        <p class="small">
          Check it yourself: <code>npm run heimdall -- disclosure check {d.id}{knownContract(d.contract) === low(CHAIN.disclosureContracts.at(-1)!) ? "" : ` --contract ${d.contract}`}</code>
        </p>
      </section>
      {view && <Inside d={d} view={view} known={done && c && c !== "failed" ? c.known.length : null} />}
      {view && <Status view={view} also={() => loadTotals(true)} />}
    </main>
    </>
  );
}

const Txs = ({ list }: { list: { tx: string }[] }) => (
  <>
    {list.slice(0, 5).map((t, i) => (
      <>
        {i > 0 && ", "}
        <Tx hash={t.tx} />
      </>
    ))}
    {list.length > 5 && " and others"}
  </>
);

function Verdict({ c, d, side, symbol }: { c: TotalCheck; d: Disclosure; side: string; symbol: string }) {
  const known = symbol.startsWith("0x") ? "this token" : symbol;
  const name = c.token ? `a token that calls itself "${symbol}" (${d.token})` : known;
  const sure = c.confirmed;
  const notes = (
    <>
      {c.token && <p>{c.token.long}</p>}
      {c.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      {c.elsewhere.map((w) => (
        <p key={w}>{w}</p>
      ))}
      {c.apart.length > 0 && (
        <p>
          {plural(c.apart.length, "more payment")} in the period {c.apart.length === 1 ? "is" : "are"} not in the total, because the auditor can read {c.apart.length === 1 ? "it" : "them"} directly: <Txs list={c.apart} />. See <a href={to.payments(d.holder)}>all payments</a>.
        </p>
      )}
      {c.mintsAndBurns.length > 0 && (
        <p>
          {plural(c.mintsAndBurns.length, "mint or burn", "mints and burns")} in the period, not counted as payments: <Txs list={c.mintsAndBurns} />. {MINTS}
        </p>
      )}
      {c.unsure.map((w) => (
        <p key={w}>{w}</p>
      ))}
    </>
  );
  const limit = <p class="limit">This cannot show whether the holder has other wallets. It covers this one token, and a payment that moved nothing, because the payer had too little, counts too.</p>;
  if (c.result === "COMPLETE")
    return (
      <Notice kind={c.warnings.length || c.token ? "warn" : "good"} title={`COMPLETE${c.token ? `, but ${c.token.short}` : ""}: the total holds all ${plural(c.payments, "payment")} ${side} this address in ${name} in this period${c.apart.length ? " that the auditor cannot read directly" : ""}, and nothing else.`} live>
        {notes}
        {limit}
      </Notice>
    );
  if (c.result === "NOT CONFIRMED" && c.disagree) {
    const x = c.differs[0]!;
    return (
      <Notice kind="bad" title="NOT CONFIRMED: the providers disagree about this total, its payments or the auditor's permissions" live>
        <p>
          {nameOf(x.only)} returned an event in block {x.block.toLocaleString("en-US")} that {nameOf(x.not)} did not return, or not the same: <Tx hash={x.tx} />. Look again in a minute, and do not rely on this total before they agree.
        </p>
        {notes}
        {limit}
      </Notice>
    );
  }
  if (c.result === "NOT CONFIRMED")
    return (
      <Notice kind="warn" title="NOT CONFIRMED: we cannot say that this total is complete" live>
        <p>It holds {c.payments === 1 ? "the 1 payment" : `all ${plural(c.payments, "payment")}`} {side} this address in {name} that we know of in this period.</p>
        <p>{sure.whole ? (c.apartConfirmed ? "But only one provider reported the total itself so far." : "But only one provider says that the auditor can read the payments that were left out.") : <>But two providers confirmed the payments only up to block {sure.to.toLocaleString("en-US")}. After that one provider reported them, and it could have left one out.</>} The data job asks a second one the next time it runs. Look again later.</p>
        {notes}
        {limit}
      </Notice>
    );
  if (c.result === "CANCELLED" || c.result === "NOT CLOSED")
    return (
      <Notice kind="warn" title={c.result === "CANCELLED" ? "CANCELLED: there is no total" : "NOT FINISHED: there is no total yet"} live>
        {limit}
      </Notice>
    );
  return (
    <Notice kind="bad" title={`NOT COMPLETE: ${[c.missing.length ? `${plural(c.missing.length, "payment")} missing` : "", c.extra.length ? `${plural(c.extra.length, "amount")} that should not be there` : ""].filter(Boolean).join(", ")}`} live>
      <ul>
        {c.missing.map((m) => (
          <li key={m.tx + m.amount}>
            Missing: a payment {d.direction === "in" ? "from" : "to"} <Address a={d.direction === "in" ? m.from : m.to} copy={false} />, <When block={m.block} />, <Tx hash={m.tx} />{m.reason === "not in the disclosure" ? "" : `: ${m.reason}`}
          </li>
        ))}
        {c.extra.map((x) => (
          <li key={x.amount}>Should not be there: {x.reason}</li>
        ))}
      </ul>
      {!sure.whole && <p>Two providers confirmed the payments up to block {sure.to.toLocaleString("en-US")}. What came after that was reported by one provider.</p>}
      {notes}
      {limit}
    </Notice>
  );
}

function Reader({ d, symbol, decimals }: { d: Disclosure; symbol: string; decimals: number | null }) {
  const w = useCell(wallet);
  if (!w)
    return (
      <div class="connect">
        <p>The contract gave access to the auditor and the holder. Connect one of these wallets to read it.</p>
        <ConnectButtons />
      </div>
    );
  const who = low(w.account) === d.auditor ? "You are the auditor." : low(w.account) === d.holder ? "You are the holder." : "Your wallet is neither the auditor nor the holder, so it has no access of its own to this total.";
  return (
    <NeedNetwork>
      <p>{who}</p>
      <Amount amount={d.total!} contract={d.contract} delegator={null} unit={symbol.startsWith("0x") ? "" : symbol} decimals={decimals} label="Read total" ready={w.chainId === CHAIN.id} />
      <p class="small">Your wallet asks for a signature. It is free and sends no transaction. The number stays in this tab.</p>
    </NeedNetwork>
  );
}

/** `known`: how many of these payments the auditor can know some other way. null: not found out yet */
function Inside({ d, view, known }: { d: Disclosure; view: View; known: number | null }) {
  const w = useCell(wallet);
  const [n, more] = useState(10);
  const included = new Set(d.amounts);
  const inside = paymentsOf(view.state, d.holder).filter((p) => included.has(p.amount) && p.token === d.token);
  if (!inside.length) return null;
  return (
    <section class="part">
      <h2>{known ? "The payments in it" : "The payments in it stay encrypted"}</h2>
      <p class="small">{d.total ? "The total gives the auditor no access to any of them." : "The auditor got no total, and no access to any of them from this."}{known === 0 && w && low(w.account) === d.auditor && " Try it: Zama's SDK, which runs in this page, looks you up in the chain's access list first, and then refuses."}</p>
      <ol class="payments">
        {inside.slice(0, n).map((p) => (
          <PaymentRow key={p.id} p={p} view={view} ready={w?.chainId === CHAIN.id} own />
        ))}
      </ol>
      {inside.length > n && (
        <button type="button" onClick={() => more(n + 25)}>
          Show more
        </button>
      )}
    </section>
  );
}
