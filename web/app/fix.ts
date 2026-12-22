import { afterText, type Finding } from "../../cli/core/fix.js";
import { low } from "../../cli/core/events.js";
import { covers, type View } from "../../cli/core/load.js";
import { resumeFix, sendFix, type FixStep, type Pending, type Signer, type Tools } from "../../cli/core/send.js";
import type { Hex } from "../../cli/lib/rpc.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { PROVIDERS } from "./site.js";
import { resumeDisclosure } from "./disclose.js";
import { resumePractice } from "./practice.js";
import { addEvents, Cell, treasury, update } from "./store.js";
import { wallet, walletProblem } from "./wallet.js";

/** The one transaction that this page follows, wherever the person goes in the app. */
export interface Fix {
  holder: string;
  finding: Pick<Finding, "id" | "account" | "what" | "short">;
  callText: string;
  step: FixStep;
}
export const fix = new Cell<Fix | null>(null);
const RUNNING = new Set<FixStep["step"]>(["checking", "asking the wallet", "waiting", "in a block", "confirming"]);
export const running = (f: Fix | null) => !!f && RUNNING.has(f.step.step);

const KEY = "heimdall.pending";
/** Kept in this browser until the transaction is decided. It holds public data only: addresses, the call and its hash. */
export function keep(p: Pending | null): void {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p));
    else localStorage.removeItem(KEY);
  } catch {
    // private mode: the transaction goes on, but a reload forgets it
  }
}
function kept(): Pending | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "null") as Pending | null;
    return p && /^0x[0-9a-f]{64}$/i.test(p.tx) && /^0x[0-9a-f]{40}$/i.test(p.holder) && Number.isInteger(p.nonce) && p.call ? p : null;
  } catch {
    return null;
  }
}

export const signer: Signer = {
  account: async () => ((await wallet.value?.found.provider.request({ method: "eth_accounts" })) as Hex[] | undefined)?.[0] ?? null,
  chainId: async () => Number(await wallet.value!.found.provider.request({ method: "eth_chainId" })),
  // The chain is named again here: a wallet that has moved to another one must refuse.
  send: async (tx) => (await wallet.value!.found.provider.request({ method: "eth_sendTransaction", params: [{ ...tx, value: "0x0", chainId: `0x${CHAIN.id.toString(16)}` }] })) as Hex,
};
const used: Tools["used"] = new Map();
export const tools = (): Tools => ({ signer, read: [PROVIDERS.events[0]!, ...PROVIDERS.views.slice(0, 2)], confirm: PROVIDERS.views, keep, problem: walletProblem, used });

const same = (a: string, b: string) => low(a) === low(b);
/** A fix that is over and not yet part of the result on screen: add its events, so that every screen changes at once. */
function apply(): void {
  const [f, t] = [fix.value, treasury.value];
  if (f?.step.step !== "ended" || !t.view || t.view.phase !== "current" || !same(t.view.map.holder, f.holder)) return;
  if (!t.view.plan.findings.some((x) => x.id === f.finding.id) || covers(t.view, f.step.block)) return;
  if (f.step.logs.length) addEvents({ logs: f.step.logs, block: f.step.block, timestamp: f.step.timestamp });
  else if (!t.busy) void update();
}
treasury.watch(apply);
fix.watch(apply);

export async function startFix(view: View, f: Finding): Promise<void> {
  if (running(fix.value)) return;
  const put = (step: FixStep) => fix.set({ holder: view.map.holder, finding: f, callText: f.call!.text, step });
  await sendFix(view, f, tools(), put);
}
export async function askAgain(): Promise<void> {
  const f = fix.value;
  if (f?.step.step !== "not confirmed" && f?.step.step !== "still there") return;
  fix.set(null);
  await update();
}
/** After a reload: go on with the transaction that was waiting. */
export function resume(): void {
  const p = kept();
  if (p?.total) return void resumeDisclosure(p);
  if (p && !p.finding) return resumePractice(p);
  if (!p?.finding) return;
  const { finding, holder, call } = p;
  void resumeFix(p, ["thirdweb"], tools(), (step) => fix.set({ holder, finding, callText: call.text, step }));
}

/** What the account can still do, from the result that already includes the fix. */
export const stillText = (f: Fix, view: View): string => afterText(f.finding as Finding, view.map).text;
