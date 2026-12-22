import { decodeErrorResult, keccak256, type Address } from "viem";
import { ACL_ABI, DISCLOSURE_ABI, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { messageOf } from "../lib/errors.js";
import { multicall } from "../lib/multicall.js";
import { patient } from "../lib/patient.js";
import { pool } from "../lib/pool.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { slim, type SlimLog } from "../lib/slim.js";
import { allowAll, discloseCall, type Scope } from "./calls.js";
import { blocksAt } from "./choose.js";
import { askSecond, confirmPayments, gapsIn, knownIn, type Confirmation, type Known } from "./confirm.js";
import { checkDisclosure, expiriesToDate, readDisclosure, type Disclosure, type DisclosureCheck } from "./disclosure.js";
import { low, type Addr } from "./events.js";
import { LoadError, type GetJson, type Provider, type View } from "./load.js";
import { firstAnswer, follow, send, type Pending, type Step, type Tools } from "./send.js";
import { DISCLOSED, type Shared } from "./site.js";
import { mergeLogs } from "./slice.js";

/** Totals: making one from a wallet (P5-E3), and checking one from a link (P5-E4). Pure but for the providers it is given. */

/** One transaction holds 123 payments at most; 100 leaves room (GATE3.md). A page sends one, the command line any number. */
export const MAX_PAYMENTS = 100;
/** New totals go to the newest contract. */
export const DISCLOSE_WITH = CHAIN.disclosureContracts.at(-1) as Address;

export interface Disclosures {
  logs: SlimLog[];
  /** the last block these events cover */
  block: number;
  /** false: no provider could supply the newest ones */
  current: boolean;
  /** who supplied the ones after the saved list. Two providers confirmed the saved ones */
  by: string | null;
}
export async function loadDisclosures(get: GetJson, providers: Provider[]): Promise<Disclosures> {
  const saved = (await get(DISCLOSED).catch((e: unknown) => {
    if (e instanceof LoadError) throw e;
    return null;
  })) as Shared | null;
  if (!saved) throw new LoadError("no data", "The saved list of totals could not be loaded. Check your connection and try again.");
  for (const p of providers) {
    try {
      const last = p === providers.at(-1);
      const ask = <T>(f: () => Promise<T>) => patient(f, { waitMs: 400, tries: last ? 5 : 1 });
      const head = Number(await ask(() => p.rpc.blockNumber("finalized")));
      const from = Array.from({ length: Math.max(0, Math.ceil((head - saved.block) / p.window)) }, (_, i) => saved.block + 1 + i * p.window);
      const topics = [[TOPIC.OPENED, TOPIC.ADDED, TOPIC.CLOSED, TOPIC.CANCELLED]];
      const parts = await pool(from, p.lanes, (f) => ask(() => p.rpc.getLogs({ address: [...CHAIN.disclosureContracts], topics }, BigInt(f), BigInt(Math.min(head, f + p.window - 1)))));
      return { logs: mergeLogs(saved.logs, parts.flat().filter((l) => !l.removed).map(slim)), block: Math.max(head, saved.block), current: true, by: p.name };
    } catch {
      // the next one
    }
  }
  return { ...saved, current: false, by: null };
}

/** A link can name any contract, and anyone can deploy one that shows a false total. */
export function knownContract(address: string): Addr | null {
  return CHAIN.disclosureContracts.map(low).find((c) => c === low(address)) ?? null;
}
export function findTotal(all: Disclosures, contract: string, id: string): Disclosure | null {
  const c = knownContract(contract);
  return c && /^[1-9]\d{0,20}$/.test(id) ? readDisclosure(all.logs, c, BigInt(id)) : null;
}

/** What the page knows, and who told it, for a comparison with a second provider. */
export const knownFrom = (view: View): Known => ({
  checked: view.saved.index.checked,
  logs: mergeLogs(mergeLogs(view.saved.file?.logs ?? [], view.saved.index.anchor), view.fresh?.logs ?? []),
  from: view.fresh?.by ?? null,
});
/** Is this token in Zama's own list? null: the list could not be read. */
export const listedIn = (view: View, token: string): boolean | null => view.check?.registry?.includes(low(token) as Addr) ?? null;

/** The events of one total: the period, the payments in it and the token are in there, and nowhere else. */
export async function confirmTotal(d: Disclosure, all: Pick<Disclosures, "logs" | "by">, k: Pick<Known, "checked" | "logs">, second: Provider[]): Promise<Pick<Confirmation, "whole" | "differs">> {
  const at = [d.opened, ...d.batches, ...(d.closed ? [d.closed] : []), ...(d.cancelled ? [d.cancelled] : [])].map((x) => x.block);
  const gaps = gapsIn(k.checked, Math.min(...at), Math.max(...at));
  if (!gaps.length) return { whole: true, differs: [] };
  const id: Hex = `0x${BigInt(d.id).toString(16).padStart(64, "0")}`;
  const mine = all.logs.filter((l) => l[4] === d.contract && l[5][1] === id);
  const r = await askSecond({ filter: { address: d.contract, topics: [[TOPIC.OPENED, TOPIC.ADDED, TOPIC.CLOSED, TOPIC.CANCELLED], id] }, gaps, mine, from: all.by, known: knownIn(k.logs, gaps) }, second);
  return { whole: !!r && !r.differs.length, differs: r?.differs ?? [] };
}

export interface TotalCheck extends DisclosureCheck {
  /** what the contract itself says, from a provider that did not supply the events. null: nobody answered */
  contract: { by: string; block: number; genuine: boolean; same: boolean } | null;
}
export interface Askable {
  /** they answer questions about the state */
  views: Provider[];
  /** they return events, for the second opinion */
  second: Provider[];
}
/**
 * No verdict without a whole history: null if it ends before the period does, or if the token has a newer balance of the
 * holder than the history knows. A balance that fits proves only that the newest payment is known, so the payments that
 * the hourly job has not confirmed are compared with a second provider (P6-A2).
 */
export async function checkTotal(d: Disclosure, all: Pick<Disclosures, "logs" | "by">, view: View, { views, second }: Askable): Promise<TotalCheck | null> {
  if (view.asOf.block < d.lastBlock) return null;
  if (view.check?.balances.some((b) => b.token === d.token && b.same === false)) return null;
  const time = (b: number) => firstAnswer(views, async (rpc) => Number((await rpc.getBlockHeader(BigInt(b))).timestamp));
  const [over, payments, total] = await Promise.all([
    blocksAt(expiriesToDate(view.state, d, view.asOf.timestamp), time, Number(CHAIN.aclDeployBlock), view.asOf.block, 15),
    confirmPayments(d, knownFrom(view), second),
    confirmTotal(d, all, knownFrom(view), second),
  ]);
  const check = checkDisclosure(view.state, d, view.asOf.timestamp, view.meta, { payments, total, listed: listedIn(view, d.token) }, over);
  let contract: TotalCheck["contract"] = null;
  for (const p of views.filter((x) => x.name !== view.fresh?.by && !view.saved.index.builtFrom.includes(x.name))) {
    try {
      const block = Math.max(view.asOf.block, Number(await p.rpc.blockNumber("finalized")));
      const [code, [r]] = await Promise.all([p.rpc.getCode(d.contract, BigInt(block)), multicall(p.rpc, [{ to: d.contract, abi: DISCLOSURE_ABI, functionName: "disclosures", args: [BigInt(d.id)] }], BigInt(block))]);
      const [holder, count, closed, cancelled, auditor, token, total] = r as [Hex, bigint, boolean, boolean, Hex, Hex, Hex];
      const same = low(holder) === d.holder && low(auditor) === d.auditor && low(token) === d.token && Number(count) === d.amounts.length && closed === !!d.closed && cancelled === !!d.cancelled && (!closed || low(total) === d.total);
      contract = { by: p.name, block, genuine: keccak256(code) === CHAIN.disclosureCode[d.contract as keyof typeof CHAIN.disclosureCode], same };
      break;
    } catch {
      // the next one
    }
  }
  return { ...check, contract };
}

const REFUSED: Record<string, string> = {
  BadAuditor: "the auditor may not be the holder or empty",
  BadPeriod: "the period is not over yet",
  TooFewAmounts: "a total needs at least 2 payments",
  AmountUsedBefore: "a payment is already in an earlier total for this auditor",
  AmountIsATotal: "one of the amounts is itself a total",
  AmountIsPublic: "one of the payments is public",
  HolderCannotRead: "the holder has no access to one of the payments",
  AuditorCanRead: "the auditor can already read one of the payments",
  AuditorIsDelegate: "the auditor is a delegate right now",
  AmountRepeated: "a payment is in the list twice",
};
/** The contract's own reason in plain words. */
export function whyRefused(data: Hex): string {
  try {
    const { errorName } = decodeErrorResult({ abi: DISCLOSURE_ABI, data });
    return `${REFUSED[errorName] ?? "it does not accept this call"} (${errorName})`;
  } catch {
    return "it gave no reason that we know";
  }
}

export type TotalStep = { part: 1 | 2; of: 1 | 2; step: Step } | { part: "done"; id: string; contract: Addr; tx: Hex; block: number; logs: SlimLog[]; timestamp: number };
/**
 * Two confirmations: let the contract use the payments, then the total itself. Payments that the contract may already use
 * are left out, so a second try after a rejection asks for one confirmation only.
 */
export async function sendTotal(scope: Scope, holder: Addr, amounts: Hex[], t: Tools, on: (s: TotalStep) => void): Promise<TotalStep> {
  if (amounts.length < 2 || amounts.length > MAX_PAYMENTS) throw new Error(`a page sends 2 to ${MAX_PAYMENTS} payments`);
  const idle = async (rpc: Rpc, signer: Addr) => {
    const [sent, waiting] = await Promise.all([rpc.nonce!(signer, "latest"), rpc.nonce!(signer, "pending")]);
    return waiting > sent ? "A transaction of this wallet is still waiting. Wait for it first." : null;
  };
  const missing = async (rpc: Rpc) => {
    const r = await multicall(rpc, amounts.map((h) => ({ to: CHAIN.acl, abi: ACL_ABI, functionName: "persistAllowed", args: [h, DISCLOSE_WITH] })), await rpc.blockNumber("latest"));
    return amounts.filter((_, i) => r[i] !== true);
  };
  let first: Hex[];
  try {
    first = await firstAnswer(t.read, missing);
  } catch (e) {
    const s: TotalStep = { part: 1, of: 2, step: { step: "refused", because: "other", why: `The checks before sending did not finish, so nothing was sent. ${messageOf(e).slice(0, 200)}` } };
    on(s);
    return s;
  }
  const note = { finding: null, ask: null, total: scope };
  if (first.length) {
    let last: TotalStep | null = null;
    const step = await send(allowAll(first, DISCLOSE_WITH), holder, t, idle, note, (step) => on((last = { part: 1, of: 2, step })));
    if (step.step !== "in a block") return last!;
  }
  const of = first.length ? 2 : 1;
  const part = first.length ? 2 : 1;
  const call = discloseCall(DISCLOSE_WITH, scope, amounts);
  // Try the call without sending it. If the contract would refuse, the holder pays nothing and reads why.
  const refuse = async (rpc: Rpc, signer: Addr) => {
    const wait = await idle(rpc, signer);
    if (wait) return wait;
    const no = await rpc.simulate!(signer, call.to, call.data);
    return no === null ? null : `The disclosure contract would refuse this: ${whyRefused(no)}. Nothing was sent.`;
  };
  let last: TotalStep | null = null;
  const step = await send(call, holder, t, refuse, note, (step) => on((last = { part, of, step })));
  if (step.step !== "in a block") return last!;
  const done = doneWith(step);
  on(done);
  return done;
}
function doneWith(step: Extract<Step, { step: "in a block" }>): TotalStep {
  const closed = step.logs.find((l) => low(l[4]) === low(DISCLOSE_WITH) && l[5][0] === TOPIC.CLOSED);
  if (!closed) throw new Error("the transaction went through, but it holds no total");
  return { part: "done", id: String(BigInt(closed[5][1]!)), contract: low(DISCLOSE_WITH), tx: step.tx, block: step.block, logs: step.logs, timestamp: step.timestamp };
}
/** Go on after a reload. After part 1 the holder has to confirm part 2, so this ends with part 1 in a block. */
export async function resumeTotal(p: Pending, t: Omit<Tools, "signer" | "problem">, on: (s: TotalStep) => void): Promise<TotalStep> {
  const part = low(p.call.to) === low(DISCLOSE_WITH) ? 2 : 1;
  let last: TotalStep | null = null;
  const step = await follow(p, t, (step) => on((last = { part, of: 2, step })));
  if (part === 1 || step.step !== "in a block") return last!;
  const done = doneWith(step);
  on(done);
  return done;
}
