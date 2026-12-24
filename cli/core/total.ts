import { decodeErrorResult, decodeFunctionData, keccak256, type Address } from "viem";
import { ACL_ABI, DISCLOSURE_ABI, DISCLOSURE_V1_ABI, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { plainly } from "../lib/errors.js";
import { multicall } from "../lib/multicall.js";
import { patient } from "../lib/patient.js";
import { pool } from "../lib/pool.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { onlyAsked, slim, type SlimLog } from "../lib/slim.js";
import { allowAll, discloseCall, type Call, type Scope } from "./calls.js";
import { blocksAt, disclosuresIn } from "./choose.js";
import { askSecond, confirmDelegations, confirmPayments, confirmReadable, gapsIn, knownIn, type Confirmation, type Known } from "./confirm.js";
import { checkDisclosure, expiriesToDate, leftOut, readDisclosure, type Disclosure, type DisclosureCheck, type Sure } from "./disclosure.js";
import { low, type Addr } from "./events.js";
import { LoadError, patience, type GetJson, type Provider, type View } from "./load.js";
import { firstAnswer, follow, send, twoAgree, undecided, type Pending, type Step, type Tools } from "./send.js";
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
  /** who supplied the ones after the saved list. Two providers confirmed the saved ones, up to block `saved` */
  by: string | null;
  saved: number;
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
      const ask = <T>(f: () => Promise<T>) => patient(f, patience(last, p));
      const head = Number(await ask(() => p.rpc.blockNumber("finalized")));
      const from = Array.from({ length: Math.max(0, Math.ceil((head - saved.block) / p.window)) }, (_, i) => saved.block + 1 + i * p.window);
      const topics = [[TOPIC.OPENED, TOPIC.ADDED, TOPIC.CLOSED, TOPIC.CANCELLED]];
      const filter = { address: [...CHAIN.disclosureContracts], topics };
      const parts = await pool(from, p.lanes, async (f) => {
        const to = Math.min(head, f + p.window - 1);
        return onlyAsked(await ask(() => p.rpc.getLogs(filter, BigInt(f), BigInt(to))), filter, f, to);
      });
      return { logs: mergeLogs(saved.logs, parts.flat().filter((l) => !l.removed).map(slim)), block: Math.max(head, saved.block), current: true, by: p.name, saved: saved.block };
    } catch {
      // the next one
    }
  }
  return { ...saved, current: false, by: null, saved: saved.block };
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

/** The delegations to this auditor since the saved history, which two providers have confirmed. The page has all of them since then. */
export const confirmNewest = (auditor: Addr, view: View, second: Provider[]) =>
  confirmDelegations(auditor, view.asOf.block, { checked: [{ from: 0, to: view.saved.index.asOf.block }], logs: mergeLogs(view.saved.index.anchor, view.fresh?.logs ?? []), from: view.fresh?.by ?? null }, second);

/** The events of one total: the period, the payments in it and the token are in there, and nowhere else. */
export async function confirmTotal(d: Disclosure, all: Pick<Disclosures, "logs" | "by" | "saved">, k: Pick<Known, "checked" | "logs">, second: Provider[]): Promise<Pick<Confirmation, "whole" | "differs">> {
  const at = [d.opened, ...d.batches, ...(d.closed ? [d.closed] : []), ...(d.cancelled ? [d.cancelled] : [])].map((x) => x.block);
  // The list can be older than the index: a tab keeps it. What came after it is from one provider, whatever the index says.
  const checked = k.checked.map((c) => ({ from: c.from, to: Math.min(c.to, all.saved) })).filter((c) => c.to >= c.from);
  const gaps = gapsIn(checked, Math.min(...at), Math.max(...at));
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
 * the data job has not confirmed are compared with a second provider (P6-A2).
 * `early` gets the verdict if the question about the newest permissions takes long. Only a contradiction changes it afterwards.
 */
export async function checkTotal(d: Disclosure, all: Pick<Disclosures, "logs" | "by" | "saved">, view: View, { views, second }: Askable, early?: (c: TotalCheck) => void, ms = 3_000): Promise<TotalCheck | null> {
  if (view.asOf.block < d.lastBlock) return null;
  if (view.check?.balances.some((b) => b.token === d.token && b.same === false)) return null;
  const time = (b: number) => twoAgree(views, async (rpc) => Number((await rpc.getBlockHeader(BigInt(b))).timestamp));
  // Whoever reported the newest events, or built the saved history, does not confirm them.
  const others = views.filter((x) => x.name !== view.fresh?.by && !view.saved.index.builtFrom.includes(x.name));
  const late = new Promise<"late">((r) => setTimeout(() => r("late"), ms));
  const newest = confirmNewest(d.auditor, view, second);
  const [over, payments, total, apart, contract] = await Promise.all([
    blocksAt(expiriesToDate(view.state, d, view.asOf.timestamp), time, Number(CHAIN.aclDeployBlock), view.asOf.block, 15),
    confirmPayments(d, knownFrom(view), second),
    confirmTotal(d, all, knownFrom(view), second),
    confirmReadable(leftOut(view.state, d).map((t) => t.amount), d.auditor, view.asOf.block, others),
    contractSays(d, view, others),
  ]);
  const verdict = (delegations: Sure["delegations"]): TotalCheck => ({ ...checkDisclosure(view.state, d, view.asOf.timestamp, view.meta, { payments, total, delegations, apart, listed: listedIn(view, d.token) }, over, disclosuresIn(all.logs)), contract });
  if (early && (await Promise.race([newest, late])) === "late") early(verdict({ whole: false, differs: [], asking: true }));
  return verdict(await newest);
}
/** What the contract itself says, from a provider that did not supply the events. */
async function contractSays(d: Disclosure, view: View, others: Provider[]): Promise<TotalCheck["contract"]> {
  const first = d.contract !== low(DISCLOSE_WITH);
  for (const p of others) {
    try {
      const block = Math.max(view.asOf.block, Number(await p.rpc.blockNumber("finalized")));
      const [code, [r]] = await Promise.all([p.rpc.getCode(d.contract, BigInt(block)), multicall(p.rpc, [{ to: d.contract, abi: first ? DISCLOSURE_V1_ABI : DISCLOSURE_ABI, functionName: "disclosures", args: [BigInt(d.id)] }], BigInt(block))]);
      const facts = r as unknown[];
      const [holder, count, closed, cancelled, auditor, token, total] = (first ? [...facts.slice(0, 3), false, ...facts.slice(3)] : facts) as [Hex, bigint, boolean, boolean, Hex, Hex, Hex];
      const same = low(holder) === d.holder && low(auditor) === d.auditor && low(token) === d.token && Number(count) === d.amounts.length && closed === !!d.closed && cancelled === !!d.cancelled && (!closed || low(total) === d.total);
      return { by: p.name, block, genuine: keccak256(code) === CHAIN.disclosureCode[d.contract as keyof typeof CHAIN.disclosureCode], same };
    } catch {
      // the next one
    }
  }
  return null;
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
/** The payments that part 1 opens are not open yet for this provider: that reason comes from Zama's contract, not from ours. */
const isOurs = (data: Hex): boolean => whyRefused(data) !== NO_REASON;
const NO_REASON = "it gave no reason that we know";
/** The contract's own reason in plain words. */
export function whyRefused(data: Hex): string {
  try {
    const { errorName } = decodeErrorResult({ abi: DISCLOSURE_ABI, data });
    return `${REFUSED[errorName] ?? "it does not accept this call"} (${errorName})`;
  } catch {
    return NO_REASON;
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
  // At once, so that a second click finds that something is on its way.
  on({ part: 1, of: 1, step: { step: "checking" } });
  let first: Hex[];
  try {
    first = await firstAnswer(t.read, missing);
  } catch (e) {
    const s: TotalStep = { part: 1, of: 2, step: { step: "refused", because: "other", why: `The checks before sending did not finish, so nothing was sent. ${plainly(e)}.` } };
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
  const [now, sleep] = [t.now ?? Date.now, t.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))];
  // Try the call without sending it. If the contract would refuse, the holder pays nothing and reads why. Right after
  // part 1 a provider may still answer from the block before it, so it gets some time (ADR-016).
  const until = now() + (first.length ? CATCH_UP : 0);
  const refuse = async (rpc: Rpc, signer: Addr) => {
    const wait = await idle(rpc, signer);
    if (wait) return wait;
    let no = await rpc.simulate!(signer, call.to, call.data);
    while (no !== null && !isOurs(no) && now() < until) {
      await sleep(1_000);
      no = await rpc.simulate!(signer, call.to, call.data);
    }
    return no === null ? null : `The disclosure contract would refuse this: ${whyRefused(no)}. Nothing was sent.`;
  };
  const step = await send(call, holder, t, refuse, note, undecided((step) => on({ part, of, step })));
  return outcome(step, holder, call, t, (s) => (on(s), s), (step) => ({ part, of, step }));
}
const CATCH_UP = 10_000;

/** The total in these events that is exactly the one that was asked for: same auditor, token, period and payments. */
function totalIn(logs: SlimLog[], holder: Addr, call: Call): Disclosure | null {
  const ours = logs.filter((l) => low(l[4]) === low(DISCLOSE_WITH));
  const { args } = decodeFunctionData({ abi: DISCLOSURE_ABI, data: call.data });
  const [auditor, token, direction, from, to, , amounts] = args as [Hex, Hex, number, bigint, bigint, Hex, Hex[]];
  const asked = JSON.stringify([holder, low(auditor), low(token), direction === 0 ? "in" : "out", Number(from), Number(to), amounts.map(low)]);
  for (const c of ours.filter((l) => l[5][0] === TOPIC.CLOSED)) {
    try {
      const d = readDisclosure(ours, DISCLOSE_WITH, BigInt(c[5][1]!));
      if (d?.closed && JSON.stringify([d.holder, d.auditor, d.token, d.direction, d.firstBlock, d.lastBlock, d.amounts]) === asked) return d;
    } catch {
      // it was opened before these events begin, so it is not the one that we have just asked for
    }
  }
  return null;
}
type InBlock = Extract<Step, { step: "in a block" }>;
const LOOK = "Look at the list of earlier totals before you try again.";
/** What became of the total. A page may say that nothing was disclosed only if that is certain. */
async function outcome(step: Step, holder: Addr, call: Call, t: Pick<Tools, "read">, end: (s: TotalStep) => TotalStep, at: (s: Step) => TotalStep): Promise<TotalStep> {
  const done = (s: Pick<InBlock, "tx" | "block" | "logs" | "timestamp">, d: Disclosure) => end({ part: "done", id: d.id, contract: low(DISCLOSE_WITH), tx: s.tx, block: s.block, logs: s.logs, timestamp: s.timestamp });
  if (step.step === "in a block") {
    const d = totalIn(step.logs, holder, call);
    return d ? done(step, d) : end(at({ step: "unclear", tx: step.tx, block: step.block, why: `The transaction went through, but it did not make the total that this page asked for. Your wallet may have sent something else. ${LOOK}` }));
  }
  if (step.step !== "replaced") return at(step);
  // Sped up: the same call under another hash, and the auditor has the total. Cancelled: there is none.
  try {
    if (step.since === undefined) throw new Error("the block in which it was sent is not known");
    const found = await firstAnswer(t.read, async (rpc) => {
      const head = Number(await rpc.blockNumber("latest"));
      const logs: SlimLog[] = [];
      for (let f = step.since!; f <= head; f += 5_000) logs.push(...(await rpc.getLogs({ address: DISCLOSE_WITH, topics: [[TOPIC.OPENED, TOPIC.ADDED, TOPIC.CLOSED]] }, BigInt(f), BigInt(Math.min(head, f + 4_999)))).map(slim));
      const d = totalIn(logs, holder, call);
      if (!d) return null;
      const { receipt } = await rpc.follow!(d.closed!.tx);
      if (!receipt) throw new Error("it has no receipt for the transaction that holds the total");
      return { d, s: { tx: d.closed!.tx, block: receipt.block, logs: receipt.logs.map(slim), timestamp: Number((await rpc.getBlockHeader(BigInt(receipt.block))).timestamp) } };
    });
    if (found) return done(found.s, found.d);
    return end(at({ step: "unclear", tx: step.tx, block: null, why: `Another transaction with the same number took its place. We found no total from you in the blocks since then, so you probably cancelled it. ${LOOK}` }));
  } catch {
    return end(at({ step: "unclear", tx: step.tx, block: null, why: `Another transaction with the same number took its place, and no provider could tell us what that one did. If you sped it up in your wallet, the auditor has the total. ${LOOK}` }));
  }
}
/** Go on after a reload. After part 1 the holder has to confirm part 2, so this ends with part 1 in a block. */
export async function resumeTotal(p: Pending, t: Omit<Tools, "signer" | "problem">, on: (s: TotalStep) => void): Promise<TotalStep> {
  const part = low(p.call.to) === low(DISCLOSE_WITH) ? 2 : 1;
  const show = (step: Step) => on({ part, of: 2, step });
  const step = await follow(p, t, part === 1 ? show : undecided(show)); // part 1 discloses nothing, whatever became of it
  if (part === 1) return { part, of: 2, step };
  return outcome(step, low(p.holder), p.call, t, (s) => (on(s), s), (step) => ({ part, of: 2, step }));
}
