import { waysOf } from "../../../cli/core/fix.js";
import type { View } from "../../../cli/core/load.js";
import { Address, Notice, Tx } from "../parts.js";
import { to } from "../site.js";
import { Status } from "../status.js";
import { FixPanel } from "../fix-panel.js";
import { Checked } from "./overview.js";

const TITLE = { move: "can move your tokens", "move later": "can move tokens you receive later", "read new": "can read your new payments", "read past": "can read past amounts" } as const;

export function FindingScreen({ view, id }: { view: View; id: string }) {
  const f = view.plan.findings.find((x) => x.id === id);
  const back = (
    <a class="back" href={to.overview(view.map.holder)}>
      Back to the overview
    </a>
  );
  if (!f)
    return (
      <main id="main">
        {back}
        <FixPanel view={view} id={id} f={null} />
        <Notice kind="info" title="This finding is not in the current result">
          <p>The permission may have ended, or the link belongs to another address.</p>
        </Notice>
        <Status view={view} />
      </main>
    );
  const everyone = f.account === "everyone";
  const can = everyone ? [f.short] : waysOf(view.map).filter((w) => w.account === f.account).map((w) => w.text);
  return (
    <main id="main" class="finding">
      {back}
      <h1>{everyone ? "Everyone can read some of your amounts" : <>This account {TITLE[f.can]}</>}</h1>
      {!everyone && (
        <p class="subject">
          <Address a={f.account} view={view} full /> <span class="tag">{f.kind === "contract" ? "a contract" : "a wallet"}</span> <Checked f={f} view={view} />
        </p>
      )}
      <section class="part">
        <h2>What it can do now</h2>
        <ul>
          {can.map((t) => (
            <li key={t}>It can {t}.</li>
          ))}
        </ul>
      </section>
      <section class="part">
        <h2>Why</h2>
        <ul class="proofs">
          {f.proof.map((p) => (
            <li key={p.tx + p.text}>
              {f.can === "read past" ? p.text : f.what} <span class="proof">Proof: <Tx hash={p.tx} /> in block {p.block.toLocaleString("en-US")}{f.can === "read past" ? ", one example" : ""}.</span>
            </li>
          ))}
        </ul>
      </section>
      <section class="part">
        <h2>What helps</h2>
        <ul>
          {f.helps.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      </section>
      <FixPanel view={view} id={id} f={f} />
      <Status view={view} />
    </main>
  );
}
