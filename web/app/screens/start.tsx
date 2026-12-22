import { useState } from "preact/hooks";
import { LoadError, parseAddress } from "../../../cli/core/load.js";
import { DEMO, to } from "../site.js";
import { useCell } from "../store.js";
import { ConnectButtons } from "../connect.js";
import { wallet } from "../wallet.js";

export function AddressForm({ label = "Treasury address", initial = "" }: { label?: string; initial?: string }) {
  const [text, set] = useState(initial);
  const [error, fail] = useState<string | null>(null);
  const go = (e: Event) => {
    e.preventDefault();
    try {
      location.hash = to.overview(parseAddress(text)).slice(1);
    } catch (x) {
      fail(x instanceof LoadError ? x.message : String(x));
    }
  };
  return (
    <form class="lookup" onSubmit={go} noValidate>
      <label for="address">{label}</label>
      <div class="field">
        <input id="address" class="mono" value={text} placeholder="0x…" spellcheck={false} autocomplete="off" autocapitalize="off" aria-invalid={!!error} aria-describedby={error ? "address-error" : undefined} onInput={(e) => (set(e.currentTarget.value), fail(null))} />
        <button class="primary">Check</button>
      </div>
      {error && (
        <p id="address-error" class="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function Start() {
  const w = useCell(wallet);
  return (
    <main class="start" id="main">
      <h1>See who can move your confidential tokens, and who can read your encrypted amounts.</h1>
      <p class="lead">Encrypted does not mean that only you can read it. Heimdall lists everyone else with access, shows the transaction that let them in, and lets you end what can be ended.</p>
      <AddressForm />
      <div class="ways">
        <section>
          <h2>Your own wallet</h2>
          {w ? (
            <a class="button" href={to.overview(w.account)}>
              Check my wallet
            </a>
          ) : (
            <ConnectButtons />
          )}
          <p class="small">Looking is free and needs no signature.</p>
        </section>
        <section>
          <h2>A demo treasury</h2>
          <a class="button" href={to.overview(DEMO)}>
            Open the demo
          </a>
          <p class="small">We planted every problem in it ourselves, on testnet.</p>
        </section>
        <section>
          <h2>Practice</h2>
          <a class="button" href={to.practice}>
            Try it with a test wallet
          </a>
          <p class="small">Make one harmless permission, find it, and end it.</p>
        </section>
      </div>
      <p class="small privacy">
        BNB Chain testnet only. No account, no tracking. The host of this page and the public blockchain nodes it asks can see which address you look up.
      </p>
    </main>
  );
}
