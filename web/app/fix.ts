import { decodeFunctionData, isAddress } from "viem";
import { discloseCall } from "../../cli/core/calls.js";
import { DISCLOSE_WITH } from "../../cli/core/total.js";
import { ACL_ABI, DISCLOSURE_ABI } from "../../cli/lib/abi.js";
import { accountOfAsk, afterText, idOfAsk, type Finding } from "../../cli/core/fix.js";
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
/** Has the page read everything up to this block? Only then may it say what an account can still do. */
export const readUpTo = (view: View, block: number): boolean => view.phase === "current" && view.asOf.block >= block;
/** Did it stop reading? Then the person has to ask again. */
export const gaveUp = (view: View, s: { tx: string; block: number }): boolean => reads.tx === s.tx && reads.n >= READS && !reads.planned && !treasury.value.busy && !readUpTo(view, s.block);
/** How often the newest events were read for one fix. The first time the block may not be final yet. */
const reads = { tx: "", n: 0, planned: false };
const READS = 4;
/**
 * A fix that is over: add its own events, so that every screen changes at once. Then read the chain again, because the
 * account may have got another way in since this page was loaded (ADR-015, P6-C3).
 */
function apply(): void {
  const [f, t] = [fix.value, treasury.value];
  if (f?.step.step !== "ended" || !t.view || t.view.phase !== "current" || !same(t.view.map.holder, f.holder)) return;
  const s = f.step;
  if (s.logs.length && !covers(t.view, s.block)) return addEvents({ logs: s.logs, block: s.block, timestamp: s.timestamp });
  if (t.busy || readUpTo(t.view, s.block)) return;
  if (reads.tx !== s.tx) Object.assign(reads, { tx: s.tx, n: 0, planned: false });
  if (reads.planned || reads.n >= READS) return;
  // At once, and then after 3, 6 and 9 seconds. Each of them asks about a hundred questions, so not for ever.
  reads.planned = true;
  setTimeout(() => {
    if (reads.tx !== s.tx) return;
    Object.assign(reads, { n: reads.n + 1, planned: false });
    void update();
  }, reads.n * 3_000);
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
/** Every page of the same address shares the storage, so what it says about a total must fit the call that was sent (ADR-022, 5). */
function isTotal(p: Pending): boolean {
  try {
    const call = decodeFunctionData({ abi: [...DISCLOSURE_ABI, ...ACL_ABI], data: p.call.data });
    const s = p.total!;
    if (!isAddress(s.auditor) && !isAddress(s.auditor, { strict: false })) return false;
    if (!isAddress(s.token, { strict: false }) || !Number.isInteger(s.from) || !Number.isInteger(s.to) || (s.direction !== "in" && s.direction !== "out") || typeof s.label !== "string") return false;
    if (call.functionName === "multicall") return low(p.call.to) === low(CHAIN.acl);
    if (call.functionName !== "disclose" || low(p.call.to) !== low(DISCLOSE_WITH)) return false;
    return p.call.data === discloseCall(DISCLOSE_WITH, s, [...call.args[6]]).data;
  } catch {
    return false;
  }
}
/** What a waiting fix says about itself. It is made from its question to the chain, and not from a text in the browser's storage. */
const TEXT = { operator: "move your tokens", delegation: "decrypt what you can read", observer: "read your new payments" } as Record<string, string>;
/** After a reload: go on with the transaction that was waiting. */
export function resume(): void {
  const p = kept();
  if (p?.total) return isTotal(p) ? void resumeDisclosure(p) : keep(null);
  if (p && !p.finding) return resumePractice(p);
  if (!p?.finding) return;
  // Every page of the same address shares this storage. The question must be about the finding that it is kept for, or
  // the chain's true answer to another question would look like the end of this permission.
  const holder = low(p.holder);
  const account = p.ask && accountOfAsk(p.ask);
  if (!p.ask || !account || idOfAsk(holder, p.ask) !== p.finding.id || !Array.isArray(p.notAsked)) return keep(null);
  const finding: Fix["finding"] = { id: p.finding.id, account, what: "", short: "" };
  void resumeFix({ ...p, holder }, tools(), (step) => fix.set({ holder, finding, callText: `End the right of ${account} to ${TEXT[p.ask!.type]}.`, step }));
}

/** What the account can still do, from the result that already includes the fix. */
export const stillText = (f: Fix, view: View): string => afterText(f.finding as Finding, view.map).text;
