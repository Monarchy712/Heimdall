import { render } from "preact";
import { isAddress } from "viem";
import { useEffect, useRef } from "preact/hooks";
import { WalletBar } from "./connect.js";
import { FixBanner, JobBanner } from "./fix-panel.js";
import { resume } from "./fix.js";
import { DemoLine, Notice, Spinner } from "./parts.js";
import { DataScreen } from "./screens/data.js";
import { Disclose } from "./screens/disclose.js";
import { FindingScreen } from "./screens/finding.js";
import { Overview } from "./screens/overview.js";
import { Payments } from "./screens/payments.js";
import { Practice } from "./screens/practice.js";
import { AddressForm, Start } from "./screens/start.js";
import { Total } from "./screens/total.js";
import { REPO, to, type Route } from "./site.js";
import { open, route, treasury, useCell } from "./store.js";

const TITLES: Record<Route["page"], string> = { start: "See who can see", overview: "Overview", finding: "Permission", payments: "Payments", disclose: "Disclose a total", data: "About this data", total: "A disclosed total", practice: "Practice", unknown: "Page not found" };

function Head({ r }: { r: Route }) {
  // Only an address: any other text from a link would stand in our own header, as if we had written it.
  const address = "address" in r && isAddress(r.address, { strict: false }) ? r.address : null;
  const tab = (page: Route["page"], href: string, text: string) => (
    <a href={href} aria-current={r.page === page || (page === "overview" && r.page === "finding") ? "page" : undefined}>
      {text}
    </a>
  );
  return (
    <header class="top">
      <a class="skip" href="#main" onClick={(e) => (e.preventDefault(), document.querySelector<HTMLElement>("h1")?.focus())}>
        Skip to the content
      </a>
      <div class="bar">
        <a class="brand" href={to.start}>
          <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
            <rect x="1" y="2" width="14" height="3" />
            <rect x="1" y="6.5" width="5" height="3" />
            <rect class="seen" x="8" y="6.5" width="7" height="3" />
            <rect x="1" y="11" width="14" height="3" />
          </svg>
          Heimdall
        </a>
        <span class="network">BNB Chain testnet</span>
        <WalletBar />
      </div>
      {address && (
        <nav aria-label="This treasury">
          <span class="mono looking" title={address}>
            {address}
          </span>
          {tab("overview", to.overview(address), "Overview")}
          {tab("payments", to.payments(address), "Payments")}
          {tab("disclose", to.disclose(address), "Disclose a total")}
          {tab("data", to.data(address), "About this data")}
        </nav>
      )}
    </header>
  );
}

function Treasury({ r }: { r: Extract<Route, { address: string }> }) {
  const t = useCell(treasury);
  useEffect(() => void open(r.address), [r.address]);
  if (t.error)
    return (
      <main id="main">
        <h1>{t.error.code === "too large" ? "Too many events for this page" : t.error.code === "not an address" || t.error.code === "typing mistake" ? "Check the address" : t.error.code === "not a treasury" ? "This is not a treasury" : t.error.code === "old browser" ? "This browser is too old" : "Nothing can be shown"}</h1>
        <Notice kind="bad" title={t.error.text} live />
        {t.error.code === "no data" || t.error.code === "being updated" || t.error.code === "damaged" || t.error.code === "bug" ? (
          <button type="button" onClick={() => open(r.address, true)}>
            Try again
          </button>
        ) : (
          <AddressForm label="Another address" initial={r.address} />
        )}
      </main>
    );
  // The same address in other letters is the same treasury: links use the mixed-case form, people paste either.
  if (!t.view || t.address.toLowerCase() !== r.address.toLowerCase())
    return (
      <main id="main">
        <h1 class="hidden">Loading</h1>
        <Spinner>Loading the saved history of this address…</Spinner>
      </main>
    );
  switch (r.page) {
    case "overview":
      return <Overview view={t.view} />;
    case "finding":
      return <FindingScreen view={t.view} id={r.id} />;
    case "data":
      return <DataScreen view={t.view} />;
    case "payments":
      return <Payments view={t.view} />;
    case "disclose":
      return <Disclose view={t.view} />;
  }
}

function focusHeadline() {
  const h = document.querySelector<HTMLElement>("h1");
  h?.setAttribute("tabindex", "-1");
  h?.focus({ preventScroll: true });
}
function App() {
  const r = useCell(route);
  const first = useRef(true);
  const key = JSON.stringify(r);
  const t = useCell(treasury);
  const loaded = !!t.view || !!t.error;
  // The headline that had the focus goes away when a treasury has loaded: hand the focus to the new one.
  useEffect(() => {
    if (loaded && !first.current && document.activeElement === document.body) focusHeadline();
  }, [loaded]);
  useEffect(() => {
    document.title = `${TITLES[r.page]} · Heimdall`;
    scrollTo(0, 0);
    // A new screen: move the reader to its headline, as a page load would.
    if (!first.current) focusHeadline();
    first.current = false;
  }, [key]);
  return (
    <>
      <Head r={r} />
      <FixBanner here={r.page === "finding" ? r.id : null} />
      {r.page !== "disclose" && <JobBanner />}
      {r.page === "start" ? (
        <Start />
      ) : "address" in r ? (
        <>
          <DemoLine holder={r.address} />
          <Treasury r={r} />
        </>
      ) : r.page === "total" ? (
        <Total contract={r.contract} id={r.id} />
      ) : r.page === "unknown" ? (
        <main id="main">
          <h1>This page does not exist</h1>
          <p>
            <a href={to.start}>Go to the start</a>
          </p>
        </main>
      ) : (
        <Practice />
      )}
      <footer>
        <p>
          Heimdall reads public data and never holds your keys. It is an independent project, not made or endorsed by Zama or BNB Chain. <a href={REPO} target="_blank" rel="noopener noreferrer">Source code</a>. <a href="licenses.md" target="_blank" rel="noopener noreferrer">Licences</a>
        </p>
      </footer>
    </>
  );
}
const root = document.getElementById("app")!;
root.textContent = "";
// Another site could show this page in a frame and lay its own words over our buttons. A header against that cannot be set
// on GitHub Pages, and the policy in the page itself does not cover frames.
if (window.top !== window.self) {
  render(
    <main id="main">
      <h1>Open Heimdall in its own tab</h1>
      <p>
        Another site shows this page inside itself, so it could hide or cover a part of it.{" "}
        <a href={location.href} target="_blank" rel="noopener noreferrer">
          Open it in a new tab
        </a>
      </p>
    </main>,
    root,
  );
} else {
  render(<App />, root);
  resume();
}
