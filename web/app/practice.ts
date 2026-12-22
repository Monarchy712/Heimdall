import { low, type Addr } from "../../cli/core/events.js";
import { covers } from "../../cli/core/load.js";
import { afterPractice, sendPractice } from "../../cli/core/practice.js";
import { follow, undecided, type Pending, type Step } from "../../cli/core/send.js";
import { tools } from "./fix.js";
import { addEvents, Cell, open, treasury } from "./store.js";

/** The practice permission that this page is sending or has sent. */
export const practice = new Cell<{ holder: Addr; step: Step } | null>(null);
export const practising = () => ["checking", "asking the wallet", "waiting"].includes(practice.value?.step.step ?? "");

/** The events of the transaction itself go into the result, so nobody has to wait for a provider to catch up. */
function apply(): void {
  const [p, { view }] = [practice.value, treasury.value];
  if (p?.step.step === "in a block" && view?.phase === "current" && low(view.map.holder) === p.holder && !covers(view, p.step.block)) addEvents(p.step);
}
treasury.watch(apply);
practice.watch(apply);

const show = (holder: Addr) => (step: Step) => {
  practice.set({ holder, step });
  if (step.step === "in a block" || step.step === "unclear") void open(holder, true);
};
export async function startPractice(holder: string): Promise<void> {
  if (practising()) return;
  // At once, so that a second click finds that something is on its way.
  practice.set({ holder: low(holder), step: { step: "checking" } });
  await sendPractice(low(holder), tools(), show(low(holder)));
}
export const resumePractice = (p: Pending) => void follow(p, tools(), undecided(show(low(p.holder)))).then((s) => afterPractice(s, low(p.holder), tools(), show(low(p.holder))));
