import { keccak256, stringToHex } from "viem";
import { low, type Addr } from "./events.js";
import type { Ask } from "./ask.js";
import { endDelegation, endObserver, endOperator, type Call } from "./calls.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import { values, type Delegate, type Exposure, type Kind, type Reader } from "./exposure.js";

/**
 * What the holder can do about each finding of a scan. Pure and without Node imports, so the CLI and the web app say and
 * send the same thing. It works from the exposure map alone, and its output is unsigned calls plus plain English.
 *
 * Three groups, and no text ever moves a finding into a better one: a permanent grant cannot be undone, by anyone.
 */
export type Group = "you can end this" | "only someone else can" | "cannot be undone";

/** Something an account can do today, as the end of the sentence "It can ...". */
export interface Way {
  key: string;
  account: Addr;
  text: string;
}
export interface Proof {
  tx: Hex;
  block: number;
  text: string;
}
export interface Finding {
  /** the same in every scan of this holder, as long as the permission exists */
  id: string;
  group: Group;
  /** "read new": a standing permission that covers payments still to come. "read past": single values, for good */
  can: "move" | "move later" | "read new" | "read past";
  account: Addr | "everyone";
  kind: Kind | "everyone";
  /** the end of the sentence "It can ..." */
  short: string;
  /** what the account can do, and why */
  what: string;
  /** the transactions that gave this access: one example for each way */
  proof: Proof[];
  /** the view calls that say whether the chain agrees. All must say yes */
  ask: Ask[];
  /** what ending it does and does not change, or what still helps */
  helps: string[];
  /** only for "you can end this" */
  call: Call | null;
  /** what the account could still do after this one call, by any other way */
  stillAfter: string[];
}
export interface Plan {
  holder: Addr;
  counts: Record<Group, number>;
  findings: Finding[];
  conclusion: string;
}

export const KNOWN = "Amounts it has already decrypted stay known to it, and nobody can see which ones those are. Treat every amount it could read as known.";
const NOT_UNDONE = "This access cannot be taken back, by you or by anyone. Only new payments can be protected.";

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const when = (u: string) => (u === "no expiry" ? "with no expiry" : `until ${u}`);
/** 128 bits: with 32, anybody could look for a token address whose finding has the same number as another one (P6-C3). */
const idOf = (key: string) => keccak256(stringToHex(key.toLowerCase())).slice(2, 34);
const some = (c: Reader["review"]) => c.amounts + c.balances + c.appValues > 0;

const operatorKey = (token: Addr, account: Addr) => `operator|${token}|${account}`;
const delegationKey = (d: Pick<Delegate, "delegator" | "account" | "contract">) => `delegation|${d.delegator}|${d.account}|${d.contract}`;
const observerKey = (token: Addr, account: Addr) => `observer|${token}|${account}`;
const grantKey = (account: Addr) => `permanent|${account}`;
/** The number of the finding that a question to the chain belongs to. */
export function idOfAsk(holder: Addr, a: Ask): string | null {
  const key = a.type === "operator" && low(a.holder) === low(holder) ? operatorKey(a.token, a.operator) : a.type === "delegation" && low(a.delegator) === low(holder) ? delegationKey({ delegator: a.delegator, account: a.delegate, contract: a.contract }) : a.type === "observer" && low(a.account) === low(holder) ? observerKey(a.token, a.observer) : null;
  return key && idOf(`${holder}|${key}`);
}
/** The account that this question is about. */
export const accountOfAsk = (a: Ask): Addr | null => (a.type === "operator" ? a.operator : a.type === "delegation" ? a.delegate : a.type === "observer" ? a.observer : null);

const ROLE: Record<Reader["roles"][number], string> = {
  token: "the token they belong to",
  "other side of a transfer": "the other side of your payments",
  "the app itself": "the app that made them",
  "an operator, for its own limit": "the operator whose encrypted limit it was",
  "Heimdall's disclosure contract": "Heimdall's disclosure contract, which can only add them up",
  "the auditor of a total you disclosed": "the auditor you disclosed a total to",
};

/** Every way in which any account can move or read something of the holder's today. */
export function waysOf(e: Exposure): Way[] {
  const out: Way[] = [];
  for (const m of e.canMove) out.push({ key: operatorKey(m.tokenAddress, m.account), account: m.account, text: `move your ${m.token} as your operator, ${m.limit ? "up to an encrypted limit, " : ""}${when(m.until)}` });
  for (const m of e.canMoveLater) out.push({ key: operatorKey(m.tokenAddress, m.account), account: m.account, text: `move ${m.limit ? "" : "any "}${m.token} you receive later, ${m.limit ? "up to an encrypted limit, " : ""}as your operator ${when(m.until)}` });
  for (const d of e.delegates) out.push({ key: delegationKey(d), account: d.account, text: `decrypt everything you can read on ${d.scope}, new payments included, as your delegate ${when(d.until)} (${values(d.count)} so far)` });
  for (const t of e.tokenLevelReaders) for (const d of t.readers) out.push({ key: delegationKey(d), account: d.account, text: `read every amount in ${t.symbol}, new payments included, because the token lets it` });
  for (const d of e.delegatesOfOthers) out.push({ key: delegationKey(d), account: d.account, text: `read ${values(d.count)} of yours, because ${d.delegator} can and lets it` });
  for (const o of e.observers) out.push({ key: observerKey(o.tokenAddress, o.account), account: o.account, text: `read every ${o.later ? "" : "new "}${o.token} payment and balance ${o.later ? "you receive later" : "of yours"}, as your observer` });
  for (const r of e.permanentAccess) {
    // Expected access is access all the same: whoever asks what an account can still do must see it.
    if (some(r.expected)) out.push({ key: `expected|${r.account}`, account: r.account, text: `read ${values(r.expected)} for good, as ${r.roles.map((x) => ROLE[x]).join(" and ")}` });
    if (some(r.review)) out.push({ key: grantKey(r.account), account: r.account, text: `read ${values(r.review)} for good${r.currentBalanceOf.length ? `, your current ${r.currentBalanceOf.join(" and ")} balance included` : ""}` });
  }
  return out;
}

/** What `account` can still do, leaving out one way. */
const still = (ways: Way[], account: Addr, without: string) => ways.filter((w) => w.account === account && w.key !== without).map((w) => w.text);
/** `short` is what a finding's own way says; anybody can make a list of thousands, so nothing here searches it again and again. */
function byAccount(ways: Way[]) {
  const [of, text] = [new Map<Addr, Way[]>(), new Map<string, string>()];
  for (const w of ways) {
    of.set(w.account, [...(of.get(w.account) ?? []), w]);
    if (!text.has(w.key)) text.set(w.key, w.text);
  }
  return { of, text };
}

/** What still helps when a grant is permanent, by how the account got it. */
function helpsWith(r: Reader): string[] {
  const out = [NOT_UNDONE];
  if (r.currentBalanceOf.length) out.push(`Your next ${r.currentBalanceOf.join(" and ")} payment, in or out, makes a new balance that this grant does not cover.`);
  const say: Partial<Record<Reader["reasons"][number]["code"], string>> = {
    "you-allowed": "Do not give this account access to single payments again. To show it numbers, disclose a total of new payments only.",
    observer: "Remove it as your observer to keep new payments from it.",
    "past-observer": "It is no longer your observer, so it gets nothing new this way.",
    operator: "The token opened payments to it that it made for you. Once it is no longer your operator, it gets nothing new this way.",
    "probable-payer": "If this is your payer, it set the amount itself and nothing is wrong. If you do not know it, ask whoever runs the contract that paid you.",
    "self-grant": "The contract took this access during a transaction. It can do that again each time you use it, so stop using it if you do not trust it.",
    "re-share": "Whoever shared this can share everything else it can read. Ask why, and give it nothing new.",
    "app-allowed": "The app decides who else can read the values it makes. Ask whoever runs it.",
    "token-allowed": "The token's own code did this. Ask the token's owner who this account is.",
    "other-side-operator": "The other side of the payment chose this operator. Only the other side can end it for new payments.",
    "other-side-observer": "The other side of the payment chose this observer. Only the other side can end it for new payments.",
  };
  for (const c of new Set(r.reasons.map((x) => x.code))) if (say[c]) out.push(say[c]!);
  return out;
}

/** Every finding of a scan, with what can be done about it. */
export function fixPlan(e: Exposure): Plan {
  const ways = byAccount(waysOf(e));
  const isLater = new Set(e.canMoveLater);
  const findings: Finding[] = [];
  const delegation = (d: Delegate, who: string) => ({
    can: "read new" as const,
    account: d.account,
    kind: d.kind,
    what: d.reason,
    proof: [{ ...d.set, text: `${who} gave or renewed this permission in this transaction.` }],
    ask: [{ type: "delegation" as const, delegator: d.delegator, delegate: d.account, contract: d.contract }],
  });
  const add = (key: string, f: Omit<Finding, "id" | "short" | "stillAfter">) => findings.push({ id: idOf(`${e.holder}|${key}`), short: ways.text.get(key) ?? `read ${values(e.public.count)}`, ...f, stillAfter: f.account === "everyone" ? [] : still(ways.of.get(f.account) ?? [], f.account, key) });

  const nothingYet = (token: string) => `You have never received ${token}, as far as this history shows. Any contract can say this about your address, so if you do not know this token, nothing of yours is in it.`;
  for (const m of [...e.canMove, ...e.canMoveLater])
    add(operatorKey(m.tokenAddress, m.account), {
      group: "you can end this",
      account: m.account,
      can: isLater.has(m) ? "move later" : "move",
      kind: m.kind,
      what: m.reason,
      proof: [{ ...m.set, text: `The contract of ${m.token} says in this transaction that you made it your operator.` }],
      ask: [{ type: "operator", token: m.tokenAddress, holder: e.holder, operator: m.account, layout: m.layout }],
      helps: isLater.has(m) ? ["Ending this now means that it can never move what you receive.", nothingYet(m.token)] : ["Ending this stops new transfers at once. Tokens it already moved stay moved."],
      call: endOperator({ token: m.tokenAddress, symbol: m.token, operator: m.account, layout: m.layout }),
    });
  for (const d of e.delegates)
    add(delegationKey(d), {
      group: "you can end this",
      ...delegation(d, "You"),
      helps: [`Ending this protects new payments. ${KNOWN}`, "If it still needs numbers: end this first, then disclose the total of payments made after that. A total that contains older payments does not protect them."],
      call: endDelegation({ delegate: d.account, contract: d.contract, scope: d.scope }),
    });
  for (const o of e.observers)
    add(observerKey(o.tokenAddress, o.account), {
      group: "you can end this",
      account: o.account,
      can: "read new",
      kind: o.kind,
      what: o.reason,
      proof: [{ ...o.set, text: `The contract of ${o.token} says in this transaction that it became your observer.` }],
      ask: [{ type: "observer", token: o.tokenAddress, account: e.holder, observer: o.account }],
      helps: o.later ? ["Removing it now means that it never gets access to anything.", nothingYet(o.token)] : ["Each new payment and balance is opened to it for good.", "Removing it protects new payments. It keeps access to everything it was given until then."],
      call: endObserver({ token: o.tokenAddress, symbol: o.token, holder: e.holder, observer: o.account }),
    });
  for (const t of e.tokenLevelReaders)
    for (const d of t.readers)
      add(delegationKey(d), {
        group: "only someone else can",
        ...delegation(d, `The token contract ${t.symbol}`),
        helps: [`Only the contract of ${t.symbol} itself can end this, if its code has a function for it. Until then it can read your new ${t.symbol} payments too.`, "Ask the token's owner, or use another token for payments that must stay private."],
        call: null,
      });
  for (const d of e.delegatesOfOthers)
    add(delegationKey(d), {
      group: "only someone else can",
      ...delegation(d, d.delegator),
      helps: [`Only ${d.delegator} can end this. It covers whatever ${d.delegator} can read, so new payments between you as well.`, `Ask ${d.delegator} to end it.`],
      call: null,
    });
  for (const r of e.permanentAccess)
    if (r.level === "REVIEW") 
      add(grantKey(r.account), {
        group: "cannot be undone",
        can: "read past",
        account: r.account,
        kind: r.kind,
        what: r.reasons.map((x) => x.text).join(" "),
        proof: r.reasons.map((x) => ({ tx: x.example.tx, block: x.example.block, text: x.text })),
        ask: r.reasons.map((x) => ({ type: "value" as const, handle: x.example.handle, account: r.account })),
        helps: helpsWith(r),
        call: null,
      });
  const p = e.public.count;
  if (some(p)) add("public", { group: "cannot be undone", can: "read past", account: "everyone", kind: "everyone", proof: e.public.reasons.map((r) => ({ tx: r.example.tx, block: r.example.block, text: r.text })), ask: e.public.reasons.map((r) => ({ type: "public" as const, handle: r.example.handle })), what: `Everyone can read ${values(p)}. ${e.public.reasons.map((r) => r.text).join(" ")}`, helps: ["A published value stays public. New payments are not affected."], call: null });

  const counts: Plan["counts"] = { "you can end this": 0, "only someone else can": 0, "cannot be undone": 0 };
  for (const f of findings) counts[f.group]++;
  return { holder: e.holder, counts, findings, conclusion: planText(counts, findings.length) };
}

function planText(c: Plan["counts"], n: number): string {
  if (!n) return "There is nothing to fix.";
  const parts = [c["you can end this"] ? `${c["you can end this"]} you can end` : "", c["only someone else can"] ? `${c["only someone else can"]} only someone else can end` : "", c["cannot be undone"] ? `${c["cannot be undone"]} that cannot be undone` : ""].filter(Boolean);
  return `${plural(n, "finding")}: ${parts.join(", ")}. Ending access protects new payments. It does not make anyone forget an amount.`;
}

/** What is true about an account once a permission has ended, from a scan made after that. Never just "fixed". */
export function afterText(f: Pick<Finding, "account" | "what">, after: Exposure): { ended: boolean; still: string[]; text: string } {
  const left = still(waysOf(after), f.account as Addr, "");
  const text = left.length
    ? `This permission is over, but ${f.account} can still ${left.length === 1 ? `${left[0]}.` : `do ${left.length} things: ${left.join("; ")}.`} ${KNOWN}`
    : `This permission is over, and we found no other way in which ${f.account} can move or read anything of yours. ${KNOWN}`;
  return { ended: true, still: left, text };
}

/** The treasury that stays exposed so that anyone can scan it. No fix is ever sent for it (ADR-013). */
export const KEEP_EXPOSED: readonly string[] = ["0xb00c0f7a9ceef24c0bace8f1c13b472dab59ace9"];

/** What a sender has to know right before it sends. Read from the chain, not from the scan. */
export interface Now {
  chainId: number;
  signer: string;
  /** latest block */
  block: number;
  /** is the permission still there? */
  active: boolean;
  /** block of the last change to this delegation; the ACL takes one change per block */
  changedInBlock: number | null;
  /** transactions of the signer that are sent but not in a block yet */
  pending: number;
}

/** The reason not to send this fix, or null. */
export function refuseFix(f: Finding | undefined, holder: string, now: Now): string | null {
  if (now.chainId !== CHAIN.id) return `The wallet is on chain ${now.chainId}. Heimdall only sends on BNB Chain testnet (${CHAIN.id}).`;
  if (KEEP_EXPOSED.includes(holder.toLowerCase())) return "This is the demo treasury that stays exposed on purpose. No fix is sent for it.";
  if (!f) return "This finding is not in the current scan. It may have ended already.";
  if (!f.call) return `Nothing can be sent for this finding: ${f.group}.`;
  if (now.signer.toLowerCase() !== holder.toLowerCase()) return `The wallet is ${now.signer}, but only the holder ${holder} can end this.`;
  if (!now.active) return "The chain says that this permission is already over. Nothing was sent.";
  if (now.pending > 0) return `${plural(now.pending, "transaction")} of this wallet ${now.pending === 1 ? "is" : "are"} still waiting. It may change the same permission, so wait for it first.`;
  if (now.changedInBlock !== null && now.changedInBlock >= now.block) return `This delegation was changed in block ${now.changedInBlock}. The ACL takes one change per block, so try again in the next one.`;
  return null;
}
