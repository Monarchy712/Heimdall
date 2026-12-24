import { low } from "../../../cli/core/events.js";
import { NOBODY } from "../../../cli/core/practice.js";
import { CHAIN } from "../../../cli/lib/chains.js";
import { ConnectButtons } from "../connect.js";
import { afterReload, job, sending } from "../disclose.js";
import { NeedNetwork, Outcome } from "../fix-panel.js";
import { fix, readUpTo, running } from "../fix.js";
import { Address, Notice, Tx } from "../parts.js";
import { practice, practising, startPractice } from "../practice.js";
import { to } from "../site.js";
import { treasury, useCell } from "../store.js";
import { wallet } from "../wallet.js";

const FAUCET = "https://www.bnbchain.org/en/testnet-faucet";
export function Practice() {
  const w = useCell(wallet);
  const p = useCell(practice);
  const other = running(useCell(fix)) || sending(useCell(job), useCell(afterReload));
  const mine = p && (!w || low(w.account) === p.holder) ? p : null;
  // Once the page has the block of this permission and does not list it any more, it was ended, and one can start again.
  const { view } = useCell(treasury);
  const block = mine?.step.step === "in a block" ? mine.step.block : 0;
  const over = !!block && !!view && low(view.map.holder) === mine!.holder && readUpTo(view, block) && !view.plan.findings.some((f) => low(f.account) === low(NOBODY));
  const given = mine?.step.step === "in a block" && !over ? mine.step : null;
  return (
    <main id="main">
      <h1>Give a harmless permission, find it, and end it</h1>
      <p class="lead">Use your own wallet on BNB Chain testnet. It takes two transactions and no real money.</p>
      <section class="part">
        <h2>What you sign</h2>
        <ul>
          <li>
            For one hour, this address may move your test tokens cUSDCMock: <Address a={NOBODY} />
          </li>
          <li>Nobody has the key of that address. It was made from a sentence, not from a key.</li>
          <li>
            The call is <span class="mono">setOperator</span> on the token <Address a={CHAIN.cUSDCMock} copy={false} />. It moves nothing, and you do not need to own the token.
          </li>
          <li>
            Each transaction costs a very small fee in test BNB. You can get some at{" "}
            <a href={FAUCET} target="_blank" rel="noopener noreferrer">
              BNB Chain's own faucet
            </a>
            .
          </li>
        </ul>
      </section>
      <section class="part fix" aria-label="Give the permission">
        <h2>{given ? "Now find it and end it" : "Give the permission"}</h2>
        {given ? (
          <Notice kind="good" title="The permission is given" live>
            <p>
              <Tx hash={given.tx} />, in block {given.block.toLocaleString("en-US")}. Your overview lists it under "Can move". Open it there and end it.
            </p>
            <a class="button" href={to.overview(mine!.holder)}>
              Find it in my overview
            </a>
          </Notice>
        ) : (
          mine && (over ? <p>You gave it and ended it. You can do both again.</p> : <Outcome s={mine.step} what="No permission was given." />)
        )}
        {!given && !practising() && (
          <>
            {!w ? (
              <div class="connect">
                <p>Connect a wallet that you use for testing only.</p>
                <ConnectButtons />
              </div>
            ) : other ? (
              <p class="none">Another transaction is on its way. Wait for it first.</p>
            ) : (
              <NeedNetwork>
                <div>
                  <button type="button" class="primary" onClick={() => startPractice(w.account)}>
                    Give the test permission
                  </button>
                </div>
              </NeedNetwork>
            )}
          </>
        )}
      </section>
    </main>
  );
}
