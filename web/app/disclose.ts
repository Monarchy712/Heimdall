import { OurWords } from "../../cli/lib/errors.js";
import type { Scope } from "../../cli/core/calls.js";
import { low } from "../../cli/core/events.js";
import { covers } from "../../cli/core/load.js";
import type { Pending } from "../../cli/core/send.js";
import { loadDisclosures, resumeTotal, sendTotal, type Disclosures, type TotalStep } from "../../cli/core/total.js";
import type { Hex } from "../../cli/lib/rpc.js";
import { mergeLogs } from "../../cli/core/slice.js";
import { tools } from "./fix.js";
import { getJson, PROVIDERS } from "./site.js";
import { addEvents, Cell, treasury } from "./store.js";

/** The list of all totals: which payments an auditor already got, and what a link points to. */
export const totals = new Cell<{ list: Disclosures | null; error: string | null; busy: boolean }>({ list: null, error: null, busy: false });
export async function loadTotals(again = false): Promise<void> {
  if (totals.value.busy || (totals.value.list?.current && !again)) return;
  totals.set({ ...totals.value, busy: true, error: null });
  try {
    totals.set({ list: await loadDisclosures(getJson, PROVIDERS.events), error: null, busy: false });
  } catch (e) {
    totals.set({ ...totals.value, error: e instanceof OurWords ? e.message : "The list of totals could not be loaded. Try again.", busy: false });
  }
}

/** The one disclosure that this page is sending, wherever the person goes in the app. */
export interface Job {
  holder: string;
  scope: Scope;
  step: TotalStep;
}
export const job = new Cell<Job | null>(null);
const RUNNING = new Set(["checking", "asking the wallet", "waiting"]);
/** Between the two parts the first one is "in a block", and the second starts by itself unless the page was reloaded. */
export const sending = (j: Job | null, resumed = false) => !!j && j.step.part !== "done" && (RUNNING.has(j.step.step.step) || (j.step.step.step === "in a block" && !resumed));
export const afterReload = new Cell(false);

function finish(holder: string, s: TotalStep): void {
  if (s.part !== "done") return void (s.step.step === "unclear" && loadTotals(true));
  const { list } = totals.value;
  if (list) totals.set({ ...totals.value, list: { ...list, logs: mergeLogs(list.logs, s.logs.filter((l) => low(l[4]) === s.contract)) } });
  const { view } = treasury.value;
  if (view?.phase === "current" && low(view.map.holder) === low(holder) && !covers(view, s.block)) addEvents(s);
}
export async function startDisclosure(holder: string, scope: Scope, amounts: Hex[]): Promise<void> {
  if (sending(job.value)) return;
  afterReload.set(false);
  finish(holder, await sendTotal(scope, low(holder), amounts, tools(), (step) => job.set({ holder, scope, step })));
}
export async function resumeDisclosure(p: Pending): Promise<void> {
  const { holder, total: scope } = p;
  afterReload.set(true);
  finish(holder, await resumeTotal(p, tools(), (step) => job.set({ holder, scope: scope!, step })));
}
