import { useEffect, useRef, useState } from "preact/hooks";
import type { Scope } from "../../../cli/core/calls.js";
import { blocksAt, choose, disclosuresIn, hasTotal, MOVABLE, PAID_ON, usedFor, type Choice, type Wanted } from "../../../cli/core/choose.js";
import { confirmPayments, type Confirmation } from "../../../cli/core/confirm.js";
import { expiriesToDate, labelProblem, MINTS, sharedWith, toItself, tokenDoubt } from "../../../cli/core/disclosure.js";
import { low, type Addr } from "../../../cli/core/events.js";
import { KEEP_EXPOSED } from "../../../cli/core/fix.js";
import { parseAddress, type View } from "../../../cli/core/load.js";
import { paymentsOf } from "../../../cli/core/payments.js";
import { confirmNewest, knownFrom, listedIn, MAX_PAYMENTS } from "../../../cli/core/total.js";
import { weigh, type Weight } from "../../../cli/core/weigh.js";
import { CHAIN } from "../../../cli/lib/chains.js";
import { OurWords, plainly } from "../../../cli/lib/errors.js";
import type { Hex } from "../../../cli/lib/rpc.js";
import { afterReload, job, loadTotals, sending, startDisclosure, totals, type Job } from "../disclose.js";
import { fix, running } from "../fix.js";
import { NeedWallet, Outcome } from "../fix-panel.js";
import { Address, Copy, Notice, plural, Spinner, Token, Tx } from "../parts.js";
import { readTogether } from "../read.js";
import { nameOf, SECOND, to } from "../site.js";
import { Status } from "../status.js";
import { useCell } from "../store.js";
import { timeOf, When } from "../when.js";

const DAY = 86_400;
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const start = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000;

interface Form {
  auditor: string;
  token: string;
  direction: "in" | "out";
  from: string;
  to: string;
  label: string;
}
/** Which events does the page have? Asking the chain about the findings makes a new view, but reads no new event. */
const eventsOf = (v: View) => [v.map.holder, v.asOf.block, v.fresh?.logs.length, v.own?.block, v.own?.logs.length].join();
interface Preview {
  wanted: Wanted;
  choice: Choice;
  /** did two providers report the same payments (P6-A2)? */
  confirmed: Confirmation;
  /** and the same delegations to this auditor (P7-F)? */
  permissions: Pick<Confirmation, "whole" | "differs">;
  /** the history that it was made from */
  /** the events that were there when it was made, see `eventsOf` */
  of: string;
}

/** Nothing that matters here happened before the access list existed. */
const firstBlock = (view: View) => Math.min(Number(CHAIN.aclDeployBlock), ...(view.state.transfers.get(low(view.map.holder) as Addr) ?? []).slice(0, 1).map((t) => t.pos.block));
/** The blocks of two days in UTC, both included. The last day may still be running: then up to the newest block we know. */
async function blocksOf(f: Form, view: View): Promise<[number, number]> {
  const [a, b] = [start(f.from), start(f.to) + DAY];
  if (!(a < b)) throw new OurWords("The first day must not be after the last day.");
  if (a > view.asOf.timestamp) throw new OurWords("This period has not begun yet.");
  const [first, last] = [firstBlock(view), view.asOf.block];
  const wanted = [a, b].filter((t) => t <= view.asOf.timestamp).map(BigInt);
  const at = await blocksAt(wanted, timeOf, first, last, 15);
  return [at.get(BigInt(a))!, b <= view.asOf.timestamp ? at.get(BigInt(b))! - 1 : last];
}

export function Disclose({ view }: { view: View }) {
  const holder = low(view.map.holder) as Addr;
  const payments = paymentsOf(view.state, holder);
  const tokens = [...new Set(payments.map((p) => p.token))];
  const list = useCell(totals);
  const j = useCell(job);
  const reloaded = useCell(afterReload);
  const other = useCell(fix);
  const mine = j && low(j.holder) === holder ? j : null;
  const busy = sending(j, reloaded);
  const [form, set] = useState<Form>(() => ({ auditor: mine?.scope.auditor ?? "", token: mine?.scope.token ?? tokens[0] ?? "", direction: mine?.scope.direction ?? "in", from: "", to: day(view.asOf.timestamp), label: mine?.scope.label ?? "" }));
  const [look, show] = useState<{ busy: boolean; error: string | null; preview: Preview | null }>({ busy: false, error: null, preview: null });
  useEffect(() => void loadTotals(), []);
  // The first day: when the history of this treasury begins. It needs one block time.
  const first = payments.at(-1)?.block;
  useEffect(() => {
    if (first) void timeOf(first).then((t) => set((f) => (f.from ? f : { ...f, from: day(t) })), () => {});
  }, [first]);

  // A token that is only in the newest events gets into the list after the form was made.
  useEffect(() => void (!form.token && tokens[0] && set((f) => ({ ...f, token: tokens[0]! }))), [tokens[0]]);

  // Each change of the form makes every check that is still running worthless: its answer is about something else (P7-F).
  const turn = useRef(0);
  const change = (x: Partial<Form>) => (turn.current++, set({ ...form, ...x }), show({ busy: false, error: null, preview: null }));
  const symbolOf = (t: string) => view.meta.tokens[t as Addr]?.symbol || t;
  const all = list.list ? disclosuresIn(list.list.logs) : [];
  const own = all.filter((d) => d.holder === holder).reverse();

  const pick = async (from: number, last: number, auditor: Addr, mine = ++turn.current) => {
    const wanted: Wanted = { holder, auditor, token: form.token as Addr, direction: form.direction, from, to: last };
    const [over, confirmed, permissions] = await Promise.all([
      blocksAt(expiriesToDate(view.state, { holder, auditor }, view.asOf.timestamp), timeOf, firstBlock(view), view.asOf.block, 15),
      confirmPayments({ ...wanted, firstBlock: from, lastBlock: last }, knownFrom(view), SECOND),
      confirmNewest(auditor, view, SECOND),
    ]);
    if (mine !== turn.current) return;
    show({ busy: false, error: null, preview: { of: eventsOf(view), wanted, confirmed, permissions, choice: choose(view.state, wanted, view.asOf.timestamp, view.meta, usedFor(all, holder, auditor), over) } });
  };
  const check = async (e: Event) => {
    e.preventDefault();
    const mine = ++turn.current;
    show({ busy: true, error: null, preview: null });
    try {
      const auditor = parseAddress(form.auditor);
      if (!form.from || !form.to) throw new OurWords("Choose the first and the last day.");
      const wrong = labelProblem(form.label);
      if (wrong) throw new OurWords(wrong);
      const [from, last] = await blocksOf(form, view);
      if (mine === turn.current) await pick(from, last, auditor, mine);
    } catch (x) {
      if (mine === turn.current) show({ busy: false, preview: null, error: x instanceof OurWords ? x.message : `The check did not finish: ${plainly(x)}. Try again.` });
    }
  };

  if (!tokens.length)
    return (
      <main id="main">
        <h1>Nothing to disclose yet</h1>
        <p class="lead">A total adds up payments, and this address has none{view.phase === "current" ? "" : " in the saved history"}.</p>
        <Status view={view} />
      </main>
    );
  // What was checked is worth something only for the events it was checked with. A done total needs no button any more.
  const old = !!look.preview && (look.preview.of !== eventsOf(view) || view.phase !== "current");
  const done = mine?.step.part === "done" && look.preview?.wanted.auditor === low(mine.scope.auditor) && look.preview.wanted.from === mine.scope.from && look.preview.wanted.to === mine.scope.to && look.preview.wanted.token === low(mine.scope.token) && look.preview.wanted.direction === mine.scope.direction;
  const p = old || done ? null : look.preview;
  return (
    <main id="main">
      <h1>Show an auditor the total, and none of the payments</h1>
      <p class="lead">A contract adds up your encrypted payments and gives the auditor one number: the sum.</p>
      <Status view={view} />
      {mine && <Sending j={mine} reloaded={reloaded} />}
      {!(mine && busy) && (
        <form class="disclose" onSubmit={check} noValidate>
          <div class="full">
            <label for="auditor">Auditor's address</label>
            <input id="auditor" class="mono" value={form.auditor} placeholder="0x…" spellcheck={false} autocomplete="off" onInput={(e) => change({ auditor: e.currentTarget.value })} />
          </div>
          <div>
            <label for="token">Token</label>
            <select id="token" value={form.token} onChange={(e) => change({ token: e.currentTarget.value })}>
              {tokens.map((t) => (
                <option key={t} value={t}>
                  {symbolOf(t).startsWith("0x") ? t : `${symbolOf(t)} (${t.slice(0, 8)}…${t.slice(-4)})`}
                </option>
              ))}
            </select>
          </div>
          <fieldset>
            <legend>Payments</legend>
            {(["in", "out"] as const).map((x) => (
              <label key={x} class="choice">
                <input type="radio" name="direction" checked={form.direction === x} onChange={() => change({ direction: x })} /> {x === "in" ? "Received" : "Sent"}
              </label>
            ))}
          </fieldset>
          <div>
            <label for="from">First day (UTC)</label>
            <input id="from" type="date" value={form.from} onInput={(e) => change({ from: e.currentTarget.value })} />
          </div>
          <div>
            <label for="to">Last day (UTC)</label>
            <input id="to" type="date" value={form.to} max={day(view.asOf.timestamp)} onInput={(e) => change({ to: e.currentTarget.value })} />
          </div>
          <div class="full">
            <label for="label">Label, for example "Q4 income"</label>
            <input id="label" value={form.label} maxLength={32} aria-describedby="label-note" onInput={(e) => change({ label: e.currentTarget.value })} />
            <p id="label-note" class="small">
              <b>The label is public.</b> So are the auditor, the token, the period and which payments are in the total. Only the amounts stay encrypted.
            </p>
          </div>
          <div class="full">
            <button class={p ? "" : "primary"} disabled={look.busy || list.busy || view.phase !== "current"}>
              {look.busy ? "Checking…" : "Check this period"}
            </button>
            {view.phase === "stale" && <p class="small">This needs the newest events, and they are missing right now.</p>}
            {old && !done && view.phase === "current" && <p class="small">This page has read newer events since your last check. Check the period again.</p>}
          </div>
          {(look.error || list.error) && (
            <p class="error full" role="alert">
              {look.error ?? list.error}
            </p>
          )}
        </form>
      )}
      {p && !(mine && busy) && <PreviewPart p={p} view={view} label={form.label} current={!!list.list?.current} shared={sharedWith(all, { holder, auditor: p.wanted.auditor, amounts: p.choice.amounts })} again={hasTotal(all, holder, p.wanted.auditor)} blocked={busy || running(other)} onSince={(from) => pick(from, p.wanted.to, p.wanted.auditor)} />}
      {own.length > 0 && (
        <section class="group">
          <header>
            <h2>Earlier totals</h2>
          </header>
          <ul class="facts">
            {own.map((d) => (
              <li key={d.contract + d.id}>
                <a href={to.total(d.contract, d.id)}>{d.label || `Total ${d.id}`}</a>, {plural(d.amounts.length, "payment")}, for <Address a={d.auditor} view={view} copy={false} />
                {d.cancelled ? ". Cancelled: the auditor got nothing." : d.closed ? "." : ". Not finished: the auditor has nothing yet."}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function PreviewPart({ p, view, label, current, shared, again, blocked, onSince }: { p: Preview; view: View; label: string; current: boolean; shared: string | null; again: boolean; blocked: boolean; onSince: (from: number) => void }) {
  const { choice: c, wanted: w } = p;
  // Payments and permissions: what two providers do not agree on stops a total, whatever it is.
  const { confirmed } = p;
  const differs = [...confirmed.differs, ...p.permissions.differs];
  const self = toItself(c.payments);
  const doubt = tokenDoubt(w.token, listedIn(view, w.token));
  const n = c.amounts.length;
  const symbol = view.meta.tokens[w.token]?.symbol || w.token;
  const scope: Scope = { auditor: w.auditor, token: w.token, direction: w.direction, from: w.from, to: w.to, label };
  if (c.problem)
    return (
      <Notice kind="bad" title="This total would give too much away, or be wrong" live>
        <p>{c.problem.text}</p>
        {(c.problem.code === "delegate" || c.problem.code === "another delegate") && (
          <p>
            <a href={to.overview(w.holder)}>Go to the overview to end it</a>
          </p>
        )}
        {c.since ? (
          <>
            <p>
              The {plural(c.since.payments, "payment")} since <When block={c.since.from} /> can be used: this auditor never had access to {c.since.payments === 1 ? "it" : "them"}.
            </p>
            <button type="button" onClick={() => onSince(c.since!.from)}>
              Use the period since then
            </button>
          </>
        ) : (
          MOVABLE.includes(c.problem.code) && <p>There is no smaller period with 2 payments that ends on this day. Choose an earlier last day.</p>
        )}
      </Notice>
    );
  return (
    <section class="part preview" aria-live="polite">
      <h2>What the auditor gets</h2>
      <p class="sum">
        One number: the sum of {plural(n, "payment")} {w.direction === "in" ? "received" : "sent"} in <Token address={w.token} symbol={symbol} view={view} />
      </p>
      <dl class="table">
        <dt>Auditor</dt>
        <dd>
          <Address a={w.auditor} view={view} full copy={false} />
        </dd>
        <dt>Period</dt>
        <dd>
          <When block={w.from} /> to <When block={w.to} />
        </dd>
        <dt>Blocks</dt>
        <dd>
          {w.from.toLocaleString("en-US")} to {w.to.toLocaleString("en-US")}
        </dd>
        <dt>Public label</dt>
        <dd>{label || "none"}</dd>
      </dl>
      <ul class="small">
        <li>The auditor cannot read any of the {n} payments. It can see who paid, and when, like everyone.</li>
        {c.mintsAndBurns > 0 && <li>{plural(c.mintsAndBurns, "mint or burn", "mints and burns")} in this period {c.mintsAndBurns === 1 ? "is" : "are"} left out. {MINTS}</li>}
        {self && <li>{self}</li>}
        {!p.permissions.whole && !differs.length && <li>Only one provider reported the newest permissions of this auditor.</li>}
        {c.apart.length > 0 && <li>{plural(c.apart.length, "payment")} in this period {c.apart.length === 1 ? "is" : "are"} left out, because the auditor can read {c.apart.length === 1 ? "it" : "them"} already. The auditor's page says so.</li>}
        <li>Whoever knows all of these payments but one can work out that one. The more payments, the safer.</li>
        {c.knows.elsewhere.map((t) => (
          <li key={t}>{t}</li>
        ))}
        <li>Once it is sent, nobody can take the total back.</li>
      </ul>
      {shared && (
        <Notice kind="warn" title="The other side gave this auditor a total too">
          <p>{shared}</p>
        </Notice>
      )}
      {again && (
        <Notice kind="info">
          <p>{PAID_ON}</p>
        </Notice>
      )}
      {doubt && (
        <Notice kind="warn" title={doubt.listed === null ? "We could not look up this token in Zama's list" : "This token is not in Zama's list"}>
          <p>{doubt.long} The auditor's page says the same next to the total.</p>
        </Notice>
      )}
      {!confirmed.whole && !confirmed.differs.length && (
        <Notice kind="warn" title="Only one provider reported your newest payments">
          <p>
            {confirmed.to < w.from ? "No second provider has confirmed the payments of this period yet. If the one that we asked left a payment out," : `Two providers confirmed your payments up to block ${confirmed.to.toLocaleString("en-US")}. If the one that we asked for the time after that left a payment out,`} the total would be wrong, and nobody could take it back. To be safe, wait a few hours, or choose an earlier last day.
          </p>
        </Notice>
      )}
      {differs.length ? (
        <Notice kind="bad" title={`The providers disagree about ${confirmed.differs.length ? "your payments" : "the permissions of this auditor"}`} live>
          <p>
            {nameOf(differs[0]!.only)} returned {confirmed.differs.length ? "a payment" : "a permission"} in block {differs[0]!.block.toLocaleString("en-US")} that {nameOf(differs[0]!.not)} did not return, or not the same: <Tx hash={differs[0]!.tx} />. Until they agree, a total could be wrong, so nothing is sent.
          </p>
        </Notice>
      ) : n > MAX_PAYMENTS ? (
        <Notice kind="warn" title={`More than ${MAX_PAYMENTS} payments`}>
          <p>This page sends at most {MAX_PAYMENTS} payments in one total. Choose a shorter period, or use the command line: npm run heimdall -- disclosure create</p>
        </Notice>
      ) : !current ? (
        <Notice kind="warn" title="Newer totals may be missing">
          <p>No provider could supply the newest totals, so we cannot tell whether this auditor already got one of these payments. Reload the page and try again.</p>
        </Notice>
      ) : KEEP_EXPOSED.includes(w.holder) ? (
        <Notice kind="info" title="The demo treasury stays as it is">
          <p>On your own treasury, the button to send this is here.</p>
        </Notice>
      ) : blocked ? (
        <p class="none">Another transaction is on its way. Wait for it first.</p>
      ) : (
        <NeedWallet holder={w.holder}>
          <Send key={`${w.auditor} ${label} ${c.amounts.join()}`} amounts={c.amounts} token={w.token} onSend={() => startDisclosure(w.holder, scope, c.amounts)} />
        </NeedWallet>
      )}
    </section>
  );
}

/** The button, after one look at the amounts that only the holder can take (P6-C1). The amounts stay in this function. */
function Send({ amounts, token, onSend }: { amounts: Hex[]; token: string; onSend: () => void }) {
  const [s, set] = useState<{ step: "start" | "reading" } | { step: "weighed"; weight: Weight } | { step: "not read"; text: string }>({ step: "start" });
  // The person can change the form while the wallet reads. Then this total is not the one on screen any more, and a total
  // for the wrong auditor cannot be taken back (P7-F).
  const here = useRef(true);
  useEffect(() => () => void (here.current = false), []);
  const go = async () => {
    set({ step: "reading" });
    const r = await readTogether(amounts, token);
    if (!here.current) return;
    if (!Array.isArray(r)) return set({ step: "not read", text: r.text });
    const weight = weigh(r);
    set({ step: "weighed", weight });
    if (!weight.refuse && !weight.warn) onSend();
  };
  const main = (text: string) => (
    <button type="button" class="primary" onClick={go}>
      {text}
    </button>
  );
  if (s.step === "reading") return <Spinner>Your wallet looks at the amounts first: a payment of 0, for example, would hide nothing. It may ask for a free signature.</Spinner>;
  if (s.step === "not read")
    return (
      <Notice kind="warn" title="We could not look at the amounts first" live>
        <p>{s.text}</p>
        <p>This matters if some of these payments are 0: the total would then show the others. Anybody can send you an empty payment.</p>
        <p class="buttons">
          {main("Try again")}
          <button type="button" onClick={onSend}>
            Disclose without this check
          </button>
        </p>
      </Notice>
    );
  if (s.step === "weighed" && s.weight.refuse)
    return (
      <Notice kind="bad" title="This total would show a payment" live>
        <p>{s.weight.refuse}</p>
      </Notice>
    );
  if (s.step === "weighed" && s.weight.warn)
    return (
      <Notice kind="warn" title="This total would tell more than a sum" live>
        <p>{s.weight.warn} Choose a longer period, or go on if that is fine with you.</p>
        <button type="button" onClick={onSend}>
          Disclose it anyway
        </button>
      </Notice>
    );
  return (
    <>
      <div>{main("Disclose this total")}</div>
      <p class="small">First your wallet reads the amounts for you, in this tab. If fewer than 2 of them are above 0, the total would show a payment, and nothing is sent. That needs a free signature. Then it asks twice: to let the contract use these payments, and for the total. It moves no tokens.</p>
    </>
  );
}

function Sending({ j, reloaded }: { j: Job; reloaded: boolean }) {
  const s = j.step;
  if (s.part === "done") {
    const link = `${location.href.split("#")[0]}${to.total(s.contract, s.id)}`;
    return (
      <Notice kind="good" title="The auditor can read the total now" live>
        <p>
          Send this link to the auditor. It holds public data only. In block {s.block.toLocaleString("en-US")}.
        </p>
        <p class="mono wrap">{link}</p>
        <p class="buttons">
          <Copy text={link} what="the link for the auditor" />
          <a class="button" href={to.total(s.contract, s.id)}>
            See what the auditor sees
          </a>
        </p>
      </Notice>
    );
  }
  const between = s.part === 1 && s.step.step === "in a block";
  if (between && reloaded)
    return (
      <Notice kind="info" title="Part 1 of 2 is done" live>
        <p>The contract may use the payments now. Check the period again below, and send the total: it needs one more confirmation.</p>
      </Notice>
    );
  return (
    <section class="part fix" aria-label="Disclosing the total">
      <h2>
        {s.of === 2 ? `Part ${s.part} of 2: ` : ""}
        {s.part === 1 && s.of === 2 ? "let the contract use these payments" : "make the total"}
      </h2>
      <p class="small">{s.part === 1 && s.of === 2 ? "This access is permanent. The contract has no way to pass it on. But never make anyone your delegate for this contract: a delegate could read all of these payments." : `The total goes to ${j.scope.auditor}, and to you.`}</p>
      <Outcome s={s.step} what="Nothing was disclosed." {...(s.part === 2 ? { done: "Part 1 is done and stays: the contract may use these payments for good. Never make anyone your delegate for it. If you try again, one confirmation is left." } : {})} />
    </section>
  );
}
