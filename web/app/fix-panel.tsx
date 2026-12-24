import { KEEP_EXPOSED, type Finding } from "../../cli/core/fix.js";
import { low } from "../../cli/core/events.js";
import type { View } from "../../cli/core/load.js";
import type { FixStep } from "../../cli/core/send.js";
import type { Call } from "../../cli/core/calls.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { ConnectButtons } from "./connect.js";
import { afterReload, job, sending } from "./disclose.js";
import { askAgain, fix, gaveUp, readUpTo, running, startFix, stillText, type Fix } from "./fix.js";
import { Address, Copy, Notice, Tx } from "./parts.js";
import { nameOf, to } from "./site.js";
import { useCell } from "./store.js";
import { switchChain, wallet, walletError } from "./wallet.js";

const ORDER = ["checking", "asking the wallet", "waiting", "confirming", "ended"] as const;
const LABEL = ["Check with the chain", "Approve in your wallet", "Wait for a block", "Ask an independent provider"];
/** Where a transaction is. The word next to each step says it, not only the mark. */
function Progress({ step, steps }: { step: FixStep["step"]; steps: number }) {
  const at = ORDER.indexOf((step === "in a block" ? "confirming" : step) as (typeof ORDER)[number]);
  return (
    <ol class="progress" aria-label="Progress" aria-live="polite">
      {LABEL.slice(0, steps).map((l, i) => (
        <li key={l} class={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          {l} <span class="state">{i < at ? "done" : i === at ? "now" : "next"}</span>
        </li>
      ))}
    </ol>
  );
}

/** Every way in which sending can go, for a fix and for a disclosure. `what`: what did not change if it failed. `done`: what an earlier transaction already did. */
export function Outcome({ s, what, done }: { s: FixStep; what: string; done?: string }) {
  switch (s.step) {
    case "refused":
    case "rejected":
      return (
        <Notice kind="warn" title={s.step === "rejected" && s.unsure ? "We cannot tell whether it was sent" : done ? "The second transaction was not sent" : "Nothing was sent"} live>
          <p>{s.why}</p>
          {s.step === "rejected" && s.unsure && <p>Look at the list of transactions in your wallet before you try again.</p>}
          {done && <p>{done}</p>}
        </Notice>
      );
    case "dropped":
      return (
        <Notice kind="warn" title="The transaction was dropped" live>
          <p>
            No provider has seen <Tx hash={s.tx} /> for two minutes, so {what[0]!.toLowerCase() + what.slice(1)} It can still get into a block later. Look at the list of transactions in your wallet before you try again.
          </p>
        </Notice>
      );
    case "replaced":
      return (
        <Notice kind="warn" title="Another transaction took its place" live>
          <p>
            Another transaction with the same number went through instead of <Tx hash={s.tx} />. You probably cancelled it in your wallet. {what} You can try again.
          </p>
        </Notice>
      );
    case "unclear":
      return (
        <Notice kind="warn" title="Look before you try again" live>
          <p>{s.why}</p>
          <p class="small">
            The transaction was <Tx hash={s.tx} />
            {s.block !== null && <>, in block {s.block.toLocaleString("en-US")}</>}.
          </p>
        </Notice>
      );
    case "reverted":
      return (
        <Notice kind="bad" title="The transaction failed" live>
          <p>
            <Tx hash={s.tx} /> is in block {s.block.toLocaleString("en-US")}, but the contract refused it. {what}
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
            {s.replaced ? <>Another transaction took the place of <Tx hash={s.tx} /></> : <>The transaction <Tx hash={s.tx} /> is in block {s.block!.toLocaleString("en-US")}</>}, but no independent provider could say whether the permission is over. Do not rely on it yet.
          </p>
          <button type="button" onClick={askAgain}>
            Read the chain again
          </button>
        </Notice>
      );
    case "ended":
      return null; // the fix screen says more about it
    default:
      return (
        <>
          <Progress step={s.step} steps={what === ENDS ? 4 : 3} />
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
const ENDS = "The permission is still there.";
function Ended({ x, view }: { x: Fix; view: View }) {
  const s = x.step;
  if (s.step !== "ended") return <Outcome s={s} what={ENDS} />;
  return (
    <Notice kind="good" title={`Ended, confirmed by ${nameOf(s.by)}`} live>
      <p>
        In block {s.block.toLocaleString("en-US")}
        {s.replaced ? ", by the transaction that replaced yours" : <>, <Tx hash={s.tx} />. It took {s.seconds.block.toFixed(0)} seconds, and {s.seconds.confirmed.toFixed(0)} until it was confirmed</>}.
      </p>
      {readUpTo(view, s.block) ? (
        <p data-testid="still">{stillText(x, view)}</p>
      ) : (
        <p role="status">{view.phase === "stale" ? "The newest events are missing right now, so we cannot say yet what else this account can do." : gaveUp(view, s) ? "The newest events do not reach this block yet, so we cannot say what else this account can do. Press \"Check again\" in a minute." : "Reading the newest events, to see what else this account can do…"}</p>
      )}
      <a class="button" href={to.overview(view.map.holder)}>
        Back to the overview
      </a>
    </Notice>
  );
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

/** Children appear only if the wallet is on BNB Chain testnet. */
export function NeedNetwork({ children }: { children: preact.ComponentChildren }) {
  const w = useCell(wallet);
  const error = useCell(walletError);
  if (!w || w.chainId === CHAIN.id) return <>{children}</>;
  return (
    <Notice kind="warn" title="Your wallet is on another network">
      <p>Heimdall only works on BNB Chain testnet.</p>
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
}
/** The account and the network that a transaction needs. Children appear only when both are right. */
export function NeedWallet({ holder, children }: { holder: string; children: preact.ComponentChildren }) {
  const w = useCell(wallet);
  if (!w)
    return (
      <div class="connect">
        <p>Connect the wallet of this treasury.</p>
        <ConnectButtons />
      </div>
    );
  return (
    <NeedNetwork>
      {low(w.account) === low(holder) ? (
        children
      ) : (
        <Notice kind="warn" title="This is not the treasury's wallet">
          <p>
            You are connected as <Address a={w.account} copy={false} />. Only <Address a={holder} copy={false} /> can do this. Switch the account in your wallet.
          </p>
        </Notice>
      )}
    </NeedNetwork>
  );
}

export function FixPanel({ view, id, f }: { view: View; id: string; f: Finding | null }) {
  const x = useCell(fix);
  const w = useCell(wallet);
  // Everything up to that block was read, and the permission is there: somebody gave it again, so it can be ended again.
  const again = x?.step.step === "ended" && f && readUpTo(view, x.step.block);
  const mine = x && !again && x.finding.id === id && low(x.holder) === low(view.map.holder) ? x : null;
  const busy = running(x) || sending(useCell(job), useCell(afterReload));
  if (!f?.call && !mine) return null;
  const switched = mine && busy && mine.step.step !== "checking" && w && low(w.account) !== low(view.map.holder);
  const demo = KEEP_EXPOSED.includes(low(view.map.holder));
  return (
    <section class="part fix" aria-label="End this permission">
      <h2>{mine?.step.step === "ended" ? "Result" : "End it"}</h2>
      {mine?.step.step !== "ended" && <p>{f?.call?.text ?? mine?.callText}</p>}
      {mine && <Ended x={mine} view={view} />}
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
/** The same for a total. Its second part starts by itself, so the person has to look at the wallet again. */
export function JobBanner() {
  const j = useCell(job);
  const reloaded = useCell(afterReload);
  if (!j) return null;
  const go = <a href={to.disclose(j.holder)}>See where it is</a>;
  if (j.step.part !== "done" && !sending(j, reloaded) && !(reloaded && j.step.step.step === "in a block")) return null;
  return (
    <div class="banner" role="status">
      <p>{j.step.part === "done" ? <>A total was disclosed. {go}</> : sending(j, reloaded) ? <>A total is being disclosed. {go}</> : <>Part 1 of a total is done, and part 2 needs you. {go}</>}</p>
    </div>
  );
}
