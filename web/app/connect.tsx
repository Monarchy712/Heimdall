import { CHAIN } from "../../cli/lib/chains.js";
import { short } from "./parts.js";
import { to } from "./site.js";
import { useCell } from "./store.js";
import { connect, disconnect, found, switchChain, wallet, walletError } from "./wallet.js";

export function ConnectButtons() {
  const all = useCell(found);
  const error = useCell(walletError);
  return (
    <>
      {all.map((f) => (
        <button type="button" key={f.id} onClick={() => connect(f)}>
          {f.icon && <img src={f.icon} alt="" width="18" height="18" />}
          Connect {f.name}
        </button>
      ))}
      {!all.length && <p class="none">No wallet was found in this browser.</p>}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
/** In the header: which wallet is connected, and whether it is on the right chain. */
export function WalletBar() {
  const w = useCell(wallet);
  const all = useCell(found);
  if (!w)
    return all.length ? (
      <button type="button" class="quiet" onClick={() => (all.length === 1 ? connect(all[0]!) : (location.hash = "/"))}>
        Connect wallet
      </button>
    ) : null;
  return (
    <div class="wallet">
      <a class="mono" href={to.overview(w.account)} title={w.account} aria-label={`Your wallet ${w.account}`}>
        {short(w.account)}
      </a>
      {w.chainId !== CHAIN.id && (
        <button type="button" class="warn-button" onClick={switchChain}>
          Wrong network: switch
        </button>
      )}
      <button type="button" class="quiet" onClick={disconnect}>
        Disconnect
      </button>
    </div>
  );
}
