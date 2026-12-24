import { useEffect, useState } from "preact/hooks";
import { low, type Addr } from "../../../cli/core/events.js";
import type { View } from "../../../cli/core/load.js";
import { delegatorFor, mayRead, paymentsOf, wayToRead, type Payment } from "../../../cli/core/payments.js";
import type { Hex } from "../../../cli/lib/rpc.js";
import { ConnectButtons } from "../connect.js";
import { NeedNetwork } from "../fix-panel.js";
import { Address, Hidden, Notice, plural, Spinner, Token, Tx } from "../parts.js";
import { amountText, keyOf, readAmount, readings, type Reading } from "../read.js";
import { to } from "../site.js";
import { Status } from "../status.js";
import { useCell } from "../store.js";
import { wallet } from "../wallet.js";
import { When } from "../when.js";

function Waiting({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1_000);
    return () => clearInterval(t);
  }, []);
  const s = Math.round((Date.now() - since) / 1000);
  return <Spinner>{s < 4 ? "Asking for the amount…" : `Asking for the amount, ${s} seconds so far. Your wallet may be waiting for a signature.`}</Spinner>;
}

/** One encrypted value: a black bar, a button, and then the amount or who refused it. */
export function Amount({ amount, contract, delegator, unit, decimals, label = "Read amount", ready }: { amount: Hex; contract: string; delegator: string | null; unit: string; decimals: number | null; label?: string; ready: boolean }) {
  const w = useCell(wallet);
  const all = useCell(readings);
  const r: Reading | undefined = w ? all.get(keyOf(w.account, amount, contract)) : undefined;
  const again = r?.state === "not read";
  return (
    <div class="amount">
      {r?.state === "read" ? (
        <p class="value">
          <b data-testid="amount">{amountText(r.value, decimals)}</b> {unit}
        </p>
      ) : r?.state === "asking" ? (
        <Waiting since={r.since} />
      ) : (
        <p class="value">
          <Hidden />
          {ready && (
            <button type="button" onClick={() => readAmount(amount, contract, delegator)}>
              {again ? "Try again" : label}
            </button>
          )}
        </p>
      )}
      {r?.state === "not read" && (
        <Notice kind={r.why.by && r.why.by !== "your wallet" ? "bad" : "warn"} title={r.why.title} live>
          <p>{r.why.text}</p>
          {r.why.by === "the SDK's check of the access list" && ready && (
            <>
              <p>That check is code in this page. Zama's network makes its own.</p>
              <button type="button" onClick={() => readAmount(amount, contract, delegator, true)}>
                Ask Zama's network anyway
              </button>
            </>
          )}
          {r.anyway && r.why.by === "Zama's relayer" && <p>For this request, the page skipped the SDK's check and sent it, signed by your wallet, to Zama's relayer. This is the relayer's own answer.</p>}
        </Notice>
      )}
    </div>
  );
}

const WORD: Record<Payment["kind"], string> = { received: "Received from", sent: "Sent to", "to itself": "Sent to itself", minted: "Minted to this address", burned: "Burned from this address" };
/** `own`: ask with the wallet's own access, never as a delegate. On the page of a total the reader is an auditor. */
export function PaymentRow({ p, view, ready, own = false }: { p: Payment; view: View; ready: boolean; own?: boolean }) {
  const w = useCell(wallet);
  const token = view.meta.tokens[p.token];
  const symbol = token?.symbol || p.token;
  const holder = view.map.holder;
  const way = w ? wayToRead(view.state, holder, w.account, p.amount) : null;
  return (
    <li class="payment">
      <p class="date">
        <When block={p.block} />
        <br />
        <Tx hash={p.tx} />
      </p>
      <div class="side">
        <p>
          {WORD[p.kind]} {p.other && <Address a={p.other} view={view} copy={false} />}
        </p>
        <p class="small">
          <Token address={p.token} symbol={symbol} view={view} />
        </p>
      </div>
      <Amount amount={p.amount} contract={p.token} delegator={way === "as a delegate" && !own ? delegatorFor(view.state, holder, w!.account, p, view.now) : null} unit={symbol.startsWith("0x") ? "" : symbol} decimals={token?.decimals ?? null} ready={ready} />
    </li>
  );
}

const PAGE = 25;
export function Payments({ view }: { view: View }) {
  const w = useCell(wallet);
  const [n, more] = useState(PAGE);
  const all = paymentsOf(view.state, view.map.holder);
  const mine = !!w && low(w.account) === low(view.map.holder);
  const open = all.filter((p) => view.state.public.has(p.amount)).length;
  const readable = w ? all.filter((p) => mayRead(view.state, w.account, p, view.now)).length : 0;
  return (
    <main id="main">
      <h1>{all.length ? plural(all.length, "payment") : view.phase === "current" ? "No payments yet" : "No payments in the saved history"}</h1>
      <p class="lead">Everyone can see who paid whom, and when. The amounts are encrypted.</p>
      <Status view={view} />
      {all.length > 0 && (
        <section class="part reader" aria-label="Who is reading">
          {!w ? (
            <div class="connect">
              <p>Connect a wallet to read the amounts it may read.</p>
              <ConnectButtons />
            </div>
          ) : (
            <NeedNetwork>
              <p>
                {mine ? (
                  readable === all.length || all.every((p) => view.state.grants.get(p.amount)?.has(low(w.account) as Addr)) ? "Your wallet is this treasury, so it can read these amounts." : "Your wallet is this treasury. The token did not open every one of these amounts to it, so it can read only some of them."
                ) : (
                  <>
                    By the access list in this history, your wallet <Address a={w.account} copy={false} /> may read {readable === 0 ? "none" : readable} of {all.length === 1 ? "this 1 payment" : `these ${all.length.toLocaleString("en-US")} payments`}.{readable < all.length && ` You can still try${readable ? " the others" : ""}: the answer comes from Zama's SDK and network, which look at the access list themselves.`}
                  </>
                )}
              </p>
              {open > 0 && <p class="small">{plural(open, "amount")} of these {open === 1 ? "is" : "are"} public: anybody can ask Zama's network for {open === 1 ? "it" : "them"}, but not on this page.</p>}
              <p class="small">The first time, your wallet asks for a signature. It is free and sends no transaction. Amounts stay in this tab and are gone when you close it.</p>
            </NeedNetwork>
          )}
        </section>
      )}
      <ol class="payments" aria-label="Payments, the newest first">
        {all.slice(0, n).map((p) => (
          <PaymentRow key={p.id} p={p} view={view} ready={w?.chainId === 97} />
        ))}
      </ol>
      {all.length > n && (
        <button type="button" onClick={() => more(n + PAGE)}>
          Show {Math.min(PAGE, all.length - n)} more
        </button>
      )}
      {all.length > 0 && (
        <p>
          Does somebody need the sum, but not the payments? <a href={to.disclose(view.map.holder)}>Disclose a total</a>
        </p>
      )}
    </main>
  );
}
