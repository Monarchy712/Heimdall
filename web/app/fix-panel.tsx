import { KEEP_EXPOSED, type Finding } from "../../cli/core/fix.js";
import { low } from "../../cli/core/events.js";
import type { View } from "../../cli/core/load.js";
import type { FixStep } from "../../cli/core/send.js";
import type { Call } from "../../cli/core/calls.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { ConnectButtons } from "./connect.js";
import { askAgain, fix, running, startFix, stillText, type Fix } from "./fix.js";
import { Address, Copy, Notice, Tx } from "./parts.js";
import { nameOf, to } from "./site.js";
import { useCell } from "./store.js";
import { switchChain, wallet, walletError } from "./wallet.js";

const ORDER = ["checking", "asking the wallet", "waiting", "confirming", "ended"] as const;
const LABEL = ["Check the permission on the chain", "Approve in your wallet", "Wait for a block", "Ask an independent provider"];
/** Where a transaction is. The word next to each step says it, not only the mark. */
export function Progress({ step }: { step: FixStep["step"] }) {
  const at = ORDER.indexOf((step === "in a block" ? "confirming" : step) as (typeof ORDER)[number]);
  return (
    <ol class="progress" aria-label="Progress" aria-live="polite">
      {LABEL.map((l, i) => (
        <li key={l} class={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          {l} <span class="state">{i < at ? "done" : i === at ? "now" : "next"}</span>
        </li>
      ))}
    </ol>
  );
}

function Outcome({ x, view }: { x: Fix; view: View }) {
  const s = x.step;
  switch (s.step) {
    case "refused":
      return (
        <Notice kind="warn" title="Nothing was sent" live>
          <p>{s.why}</p>
        </Notice>
      );
    case "rejected":
      return (
        <Notice kind="warn" title="Nothing was sent" live>
          <p>{s.why}</p>
        </Notice>
      );
    case "dropped":
      return (
        <Notice kind="warn" title="The transaction was dropped" live>
          <p>
            No provider has seen <Tx hash={s.tx} /> for two minutes. Nothing changed. You can try again.
          </p>
        </Notice>
      );
    case "replaced":
      return (
        <Notice kind="warn" title="Another transaction took its place" live>
          <p>
            You probably cancelled <Tx hash={s.tx} /> in your wallet. The permission is still there. You can try again.
          </p>
        </Notice>
      );
    case "reverted":
      return (
        <Notice kind="bad" title="The transaction failed" live>
          <p>
            <Tx hash={s.tx} /> is in block {s.block.toLocaleString("en-US")}, but the contract refused it. Nothing changed, and the permission is still there.
          </p>
        </Notice>
      );
    case "still there":
      return (
        <Notice kind="bad" title="The permission is still there" live>
          <p>
            The transaction <Tx hash={s.tx} /> went through, but {nameOf(s.by)} says at block {s.block.toLocaleString("en-US")} that the permission has not ended. Someone may have given it again.
          </p>
          <button type="button" onClick={askAgain}>
            Read the chain again
          </button>
        </Notice>
      );
    case "not confirmed":
      return (
        <Notice kind="warn" title="NOT CONFIRMED" live>
          <p>
            The transaction <Tx hash={s.tx} /> is in block {s.block.toLocaleString("en-US")}, but no independent provider answered. Do not rely on it yet.
          </p>
          <button type="button" onClick={askAgain}>
            Read the chain again
          </button>
        </Notice>
      );
    case "ended":
      return (
        <Notice kind="good" title={`Ended, confirmed by ${nameOf(s.by)}`} live>
          <p>
            In block {s.block.toLocaleString("en-US")}
            {s.replaced ? ", by the transaction that replaced yours" : <>, <Tx hash={s.tx} />. It took {s.seconds.block.toFixed(0)} seconds, and {s.seconds.confirmed.toFixed(0)} until it was confirmed</>}.
          </p>
          <p data-testid="still">{stillText(x, view)}</p>
          <a class="button" href={to.overview(view.map.holder)}>
            Back to the overview
          </a>
        </Notice>
      );
    default:
      return (
        <>
          <Progress step={s.step} />
          {s.step === "asking the wallet" && <p>Your wallet shows the request now. Check that the contract and the network are right, then approve it.</p>}
          {s.step === "waiting" && (
            <p>
              Sent: <Tx hash={s.tx} />. {s.slow ? "This takes longer than usual. You can speed it up or cancel it in your wallet. We keep watching." : "You can close this page. We go on when you come back."}
            </p>
          )}
        </>
      );
  }
}

/** For a multisig or a wallet that this page cannot reach (P5-D4). */
export function Unsigned({ call }: { call: Call }) {
  return (
    <details>
      <summary>Copy the unsigned call, for a multisig</summary>
      <dl class="table">
        <dt>Network</dt>
        <dd>BNB Chain testnet ({CHAIN.id})</dd>
        <dt>To</dt>
        <dd>
          <span class="mono wrap">{call.to}</span> <Copy text={call.to} what="the contract address" />
        </dd>
        <dt>Value</dt>
        <dd>0</dd>
        <dt>Data</dt>
        <dd>
          <span class="mono wrap">{call.data}</span> <Copy text={call.data} what="the call data" />
        </dd>
      </dl>
      <p class="small">The holder itself must make this call. We have not tested it with any multisig product.</p>
    </details>
  );
}

/** The account and the network that a transaction needs. Children appear only when both are right. */
export function NeedWallet({ holder, children }: { holder: string; children: preact.ComponentChildren }) {
  const w = useCell(wallet);
  const error = useCell(walletError);
  if (!w)
    return (
      <div class="connect">
        <p>Connect the wallet of this treasury.</p>
        <ConnectButtons />
      </div>
    );
  if (w.chainId !== CHAIN.id)
    return (
      <Notice kind="warn" title="Your wallet is on another network">
        <p>Heimdall only sends on BNB Chain testnet.</p>
        <button type="button" onClick={switchChain}>
          Switch to BNB Chain testnet
        </button>
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
      </Notice>
    );
  if (low(w.account) !== low(holder))
    return (
      <Notice kind="warn" title="This is not the treasury's wallet">
        <p>
          You are connected as <Address a={w.account} copy={false} />. Only <Address a={holder} copy={false} /> can do this. Switch the account in your wallet.
        </p>
      </Notice>
    );
  return <>{children}</>;
}

export function FixPanel({ view, id, f }: { view: View; id: string; f: Finding | null }) {
  const x = useCell(fix);
  const w = useCell(wallet);
  const mine = x && x.finding.id === id && low(x.holder) === low(view.map.holder) ? x : null;
  const busy = running(x);
  if (!f?.call && !mine) return null;
  const switched = mine && busy && mine.step.step !== "checking" && w && low(w.account) !== low(view.map.holder);
  const demo = KEEP_EXPOSED.includes(low(view.map.holder));
  return (
    <section class="part fix" aria-label="End this permission">
      <h2>{mine?.step.step === "ended" ? "Result" : "End it"}</h2>
      {mine?.step.step !== "ended" && <p>{f?.call?.text ?? mine?.callText}</p>}
      {mine && <Outcome x={mine} view={view} />}
      {switched && (
        <Notice kind="info" title="You switched to another account" live>
          <p>
            The request belongs to <Address a={view.map.holder} copy={false} />. It goes on without a change.
          </p>
        </Notice>
      )}
      {f?.call && !(mine && busy) && mine?.step.step !== "ended" && (
        <>
          {demo ? (
            <Notice kind="info" title="The demo treasury stays as it is">
              <p>We leave its problems in place so that everyone can look at them. On your own treasury, the button to end this is here.</p>
            </Notice>
          ) : view.phase !== "current" ? (
            <Notice kind="warn" title="Fixes are switched off">
              <p>The newest events are missing, so this page may be out of date.</p>
            </Notice>
          ) : busy ? (
            <p class="none">Another transaction is on its way. Wait for it first.</p>
          ) : (
            <NeedWallet holder={view.map.holder}>
              <div>
                <button type="button" class="primary" onClick={() => startFix(view, f)}>
                  End this permission
                </button>
              </div>
              <p class="small">One transaction from your wallet. It moves no tokens and costs a small network fee in test BNB.</p>
            </NeedWallet>
          )}
          <Unsigned call={f.call} />
        </>
      )}
    </section>
  );
}

/** On every other screen: one line about the transaction that is on its way, with a link to it. */
export function FixBanner({ here }: { here: string | null }) {
  const x = useCell(fix);
  if (!x || x.finding.id === here || !["asking the wallet", "waiting", "in a block", "confirming"].includes(x.step.step)) return null;
  return (
    <div class="banner" role="status">
      <p>
        A transaction is on its way: {x.callText} <a href={to.finding(x.holder, x.finding.id)}>See where it is</a>
      </p>
    </div>
  );
}
