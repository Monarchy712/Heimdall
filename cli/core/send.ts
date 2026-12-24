import { CHAIN } from "../lib/chains.js";
import { OurWords, plainly } from "../lib/errors.js";
import type { Followed, Hex, RawLog, Rpc } from "../lib/rpc.js";
import { slim, type SlimLog } from "../lib/slim.js";
import { confirmEnded, knownChange, lookNow, type Ask, type Confirmation } from "./ask.js";
import type { Call, Scope } from "./calls.js";
import { low, type Addr } from "./events.js";
import { KEEP_EXPOSED, refuseFix, type Finding, type Now } from "./fix.js";
import type { View } from "./load.js";

/**
 * Sending one transaction from somebody's own wallet, and following it until the chain has decided (P5-D1, D2). Pure but
 * for the wallet and the providers it is given. It never signs, and never says that something worked because it was sent.
 */
export interface Signer {
  account(): Promise<Addr | null>;
  chainId(): Promise<number>;
  send(tx: { from: Addr; to: Addr; data: Hex }): Promise<Hex>;
}
type Source = { name: string; rpc: Rpc };

/** What is kept in the browser while a transaction waits, so that a reload loses nothing. Public data only. */
export interface Pending {
  holder: Addr;
  tx: Hex;
  nonce: number;
  /** when it was sent, in milliseconds */
  at: number;
  call: Call;
  /** for a fix: the finding it ends */
  finding: Pick<Finding, "id" | "account" | "what" | "short"> | null;
  /** for a disclosure: what the holder chose, so that the form can be shown again. All of it becomes public anyway */
  total?: Scope;
  ask: Ask | null;
  /** for a fix: who collected or supplied the history. They never confirm that it worked (ADR-012) */
  notAsked?: string[];
  /** for a disclosure: the newest block when it was sent. Whatever became of it can only be in a later one */
  since?: number;
}
export type Step =
  | { step: "checking" }
  | { step: "refused"; because: "chain" | "account" | "other"; why: string }
  | { step: "asking the wallet" }
  /** `unsure`: the wallet gave an error of its own, and some wallets do that after they have sent */
  | { step: "rejected"; why: string; unsure?: true }
  | { step: "waiting"; tx: Hex; slow: boolean }
  /** its number was used by another transaction: sped up, or cancelled, in the wallet. Only the chain knows which */
  | { step: "replaced"; tx: Hex; since?: number }
  /** nobody may say that it worked, or that it did not */
  | { step: "unclear"; tx: Hex; block: number | null; why: string }
  | { step: "dropped"; tx: Hex }
  | { step: "reverted"; tx: Hex; block: number }
  | { step: "in a block"; tx: Hex; block: number; timestamp: number; logs: SlimLog[]; seconds: number; from: string };
export type FixStep =
  | Step
  | { step: "confirming"; tx: Hex; block: number }
  | { step: "ended"; tx: Hex; by: string; block: number; timestamp: number; logs: SlimLog[]; seconds: { block: number; confirmed: number }; replaced: boolean }
  | { step: "not confirmed"; tx: Hex; block: number | null; why: string; replaced: boolean }
  | { step: "still there"; tx: Hex; by: string; block: number };

export interface Tools {
  signer: Signer;
  /** for reading the chain and for following a transaction: the first one that answers */
  read: Source[];
  /** for the independent answer */
  confirm: Source[];
  /** keep or forget the waiting transaction */
  keep: (p: Pending | null) => void;
  /** a wallet's error in plain words, and whether the person said no */
  problem: (e: unknown) => { code: number | null; text: string };
  /** the next transaction number of each account, as far as this session knows: a node can lag behind it */
  used?: Map<Addr, number>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}
const sleepFor = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Ask one provider after the other. Throws only if none of them answers. */
export async function firstAnswer<T>(sources: Source[], f: (rpc: Rpc) => Promise<T>): Promise<T> {
  const failed: string[] = [];
  for (const s of sources) {
    try {
      return await f(s.rpc);
    } catch (e) {
      failed.push(`${s.name}: ${plainly(e)}`);
    }
  }
  throw new OurWords(failed.join("; ") || "no provider");
}
/** For a fact that everything after it rests on, such as the time of a block: the first answer that two providers give. */
export async function twoAgree<T extends string | number>(sources: Source[], f: (rpc: Rpc) => Promise<T>): Promise<T> {
  const ask = (s: Source): Promise<T | null> => f(s.rpc).then((x) => x, () => null);
  const said = (await Promise.all(sources.slice(0, 2).map(ask))) as (T | null)[];
  for (let next = 2; ; next++) {
    const agreed = said.find((x, i) => x !== null && said.indexOf(x) < i);
    if (agreed !== undefined && agreed !== null) return agreed;
    const s = sources[next];
    if (!s) throw new OurWords("no two providers gave the same answer");
    said.push(await ask(s));
  }
}

/** The person said no, another request is still open, or the site may not use the account (EIP-1193, EIP-1474): only then is it sure. */
const NOT_SENT = new Set<number | null>([4001, 4100, -32002]);
const because = (n: Pick<Now, "chainId" | "signer">, holder: Addr) => (n.chainId !== CHAIN.id ? "chain" : low(n.signer) !== low(holder) ? "account" : "other");

/**
 * Check, ask the wallet, and follow. `refuse` sees the chain as it is right now and gives a reason not to send. The
 * wallet is looked at twice, because a person can change the account or the chain while the checks run.
 */
export async function send(call: Call, holder: Addr, t: Tools, refuse: (rpc: Rpc, signer: Addr, chainId: number) => Promise<string | null>, note: Pick<Pending, "finding" | "ask" | "total" | "notAsked">, on: (s: Step) => void): Promise<Step> {
  const end = (s: Step) => (on(s), s);
  on({ step: "checking" });
  if (KEEP_EXPOSED.includes(low(holder))) return end({ step: "refused", because: "other", why: "This is the demo treasury that stays exposed on purpose. Nothing is sent for it." });
  const wallet = async () => ({ signer: (await t.signer.account()) ?? ("0x" as Addr), chainId: await t.signer.chainId() });
  let nonce: number;
  let since: number | undefined;
  try {
    const w = await wallet();
    if (w.signer === "0x") return end({ step: "refused", because: "account", why: "No wallet is connected." });
    const why = w.chainId === CHAIN.id && low(w.signer) === low(holder) ? await firstAnswer(t.read, (rpc) => refuse(rpc, w.signer, w.chainId)) : refuseWallet(w, holder);
    if (why) return end({ step: "refused", because: because(w, holder), why });
    nonce = Math.max(await firstAnswer(t.read, (rpc) => rpc.nonce!(w.signer, "latest")), t.used?.get(low(holder)) ?? 0);
    if (note.total) since = Number(await firstAnswer(t.read, (rpc) => rpc.blockNumber("latest")));
    const again = refuseWallet(await wallet(), holder);
    if (again) return end({ step: "refused", because: "account", why: `The wallet changed while we checked. ${again}` });
  } catch (e) {
    return end({ step: "refused", because: "other", why: `The checks before sending did not finish, so nothing was sent. ${plainly(e)}.` });
  }
  on({ step: "asking the wallet" });
  let tx: Hex;
  try {
    tx = await t.signer.send({ from: low(holder), to: call.to, data: call.data });
  } catch (e) {
    const { code, text } = t.problem(e);
    return end({ step: "rejected", why: text, ...(NOT_SENT.has(code) ? {} : { unsure: true }) });
  }
  if (!/^0x[0-9a-f]{64}$/i.test(tx)) return end({ step: "rejected", why: "Your wallet gave no transaction number.", unsure: true });
  const pending: Pending = { holder: low(holder), tx, nonce, at: (t.now ?? Date.now)(), call, ...note, ...(since === undefined ? {} : { since }) };
  t.keep(pending);
  return follow(pending, t, on);
}
export function refuseWallet(w: Pick<Now, "chainId" | "signer">, holder: Addr): string | null {
  if (w.chainId !== CHAIN.id) return `The wallet is on another network (chain ${w.chainId}). Heimdall only sends on BNB Chain testnet (${CHAIN.id}).`;
  if (low(w.signer) !== low(holder)) return `The wallet is ${w.signer}, but only ${holder} can do this.`;
  return null;
}

/** The first provider that knows the transaction. `all`: every one of them answered, so "not seen" means something. */
async function find(read: Source[], tx: Hex): Promise<{ f: Followed; rpc: Rpc; name: string; all: boolean }> {
  let last: { f: Followed; rpc: Rpc; name: string } | null = null;
  let all = true;
  for (const { rpc, name } of read) {
    try {
      last = { f: await rpc.follow!(tx), rpc, name };
      if (last.f.receipt || last.f.seen) break;
    } catch {
      all = false;
    }
  }
  if (!last) throw new Error("no provider answered");
  return { ...last, all };
}

/** "Replaced" is no answer yet: the chain still has to say what the other transaction did. Until then nobody knows. */
export const undecided = (on: (s: Step) => void) => (s: Step) => on(s.step === "replaced" ? { step: "waiting", tx: s.tx, slow: true } : s);

/** Only the events of this transaction: one with another block could push a confirmed event out of the history (ADR-023, 1). */
const ofThis = (logs: RawLog[], tx: Hex, block: number) => logs.filter((l) => Number(l.blockNumber) === block && low(l.transactionHash) === low(tx));
const SLOW = 30_000;
/** A transaction that no provider has seen for this long was dropped. */
const LOST = 120_000;
/** Follow a transaction until it is in a block, or can no longer get into one. Also used after a reload. */
export async function follow(p: Pending, t: Omit<Tools, "signer" | "problem">, on: (s: Step) => void): Promise<Step> {
  const [now, sleep] = [t.now ?? Date.now, t.sleep ?? sleepFor];
  const end = (s: Step) => (t.keep(null), on(s), s);
  const started = now();
  let lastSeen = started;
  let gone = 0;
  // The number that we expected. The person may have sent something else while the wallet's window was open.
  let { nonce } = p;
  let slow: boolean | null = null;
  for (;;) {
    const isSlow = now() - p.at > SLOW;
    if (isSlow !== slow) on({ step: "waiting", tx: p.tx, slow: (slow = isSlow) });
    try {
      const { f, rpc, name, all } = await find(t.read, p.tx);
      nonce = f.nonce ?? nonce;
      if (f.receipt) {
        const { ok, block, logs } = f.receipt;
        t.used?.set(p.holder, Math.max(nonce + 1, t.used.get(p.holder) ?? 0));
        if (!ok) return end({ step: "reverted", tx: p.tx, block });
        // This time decides which permissions are over. One provider could name a much later one, and hide those that are
        // not, so the earliest of all answers counts. An earlier time than the page's own changes nothing (P7-F).
        // A slow provider is not waited for: two seconds after the first answer are enough.
        const seconds = Math.max(0, (now() - p.at) / 1000);
        const times: number[] = [];
        let first = () => {};
        const one = new Promise<void>((r) => (first = r));
        const all = t.read.map((s) => s.rpc.getBlockHeader(BigInt(block)).then((h) => (times.push(Number(h.timestamp)), first()), () => {}));
        await Promise.race([Promise.all(all), one.then(() => sleep(2_000))]);
        if (!times.length) throw new Error("no provider knows this block yet");
        if (!p.ask) t.keep(null); // a fix is over only after somebody independent says so
        const s: Step = { step: "in a block", tx: p.tx, block, timestamp: Math.min(...times), logs: ofThis(logs, p.tx, block).map(slim), seconds, from: name };
        on(s);
        return s;
      }
      if (f.seen || !all) lastSeen = now();
      // Nobody knows it, and its number is taken: another transaction went through instead. A provider may be a moment
      // behind with the receipt, so ask five times.
      gone = !f.seen && (await rpc.nonce!(p.holder, "latest")) > nonce ? gone + 1 : 0;
      if (gone >= 5) return end({ step: "replaced", tx: p.tx, ...(p.since === undefined ? {} : { since: p.since }) });
      if (now() - lastSeen > LOST) return end({ step: "dropped", tx: p.tx });
    } catch {
      // nobody answered this time: the transaction goes on without us, so keep asking
    }
    await sleep(gone ? 1_500 : 1_000);
  }
}

/** End one permission: every guard of `refuseFix`, then the wallet, then an independent answer (ADR-015). */
export async function sendFix(view: View, f: Finding, t: Tools, on: (s: FixStep) => void): Promise<FixStep> {
  const holder = low(view.map.holder);
  if (view.phase !== "current" || !f.call) {
    const s: FixStep = { step: "refused", because: "other", why: f.call ? "The newest events are missing, so this page may be out of date. Nothing is sent until it is current." : `Nothing can be sent for this finding: ${f.group}.` };
    on(s);
    return s;
  }
  const known = { known: knownChange(view.state, holder, f), upTo: view.asOf.block };
  const refuse = async (rpc: Rpc, signer: Addr, chainId: number) => refuseFix(f, holder, await lookNow(rpc, f, signer, chainId, known));
  const ask = f.ask[0]!;
  const notAsked = [...view.saved.index.builtFrom, ...(view.fresh ? [view.fresh.by] : [])];
  const s = await send(f.call, holder, t, refuse, { finding: { id: f.id, account: f.account, what: f.what, short: f.short }, ask, notAsked }, undecided(on));
  return after(s, { ask, notAsked }, t, on);
}
/** Go on with a fix that was sent before a reload. */
export async function resumeFix(p: Pending, t: Omit<Tools, "signer" | "problem">, on: (s: FixStep) => void): Promise<FixStep> {
  return after(await follow(p, t, undecided(on)), p, t, on);
}
async function after(s: Step, p: Pick<Pending, "ask" | "notAsked">, t: Omit<Tools, "signer" | "problem">, on: (s: FixStep) => void): Promise<FixStep> {
  if ((s.step !== "in a block" && s.step !== "replaced") || !p.ask) return s;
  const now = t.now ?? Date.now;
  const began = now();
  const inBlock = s.step === "in a block" ? s : null;
  const block = inBlock?.block ?? (await firstAnswer(t.read, (rpc) => rpc.blockNumber("latest")).then(Number, () => null));
  if (block === null) {
    // An answer from an unknown block may be older than the permission, and then it says that there is none.
    const none: FixStep = { step: "not confirmed", tx: s.tx, block, why: "no provider could say which block is the newest", replaced: true };
    return t.keep(null), on(none), none;
  }
  on({ step: "confirming", tx: s.tx, block });
  const c: Confirmation = await confirmEnded(p.ask, t.confirm, [...(p.notAsked ?? []), ...(inBlock ? [inBlock.from] : [])], block);
  t.keep(null);
  // The one that took its place did not end the permission: it was cancelled.
  if (s.step === "replaced" && c.ended === false) return on(s), s;
  const out: FixStep = c.ended
    ? { step: "ended", tx: s.tx, by: c.by!, block: inBlock?.block ?? c.block!, timestamp: inBlock?.timestamp ?? Math.floor(now() / 1000), logs: inBlock?.logs ?? [], seconds: { block: inBlock?.seconds ?? 0, confirmed: (inBlock?.seconds ?? 0) + (now() - began) / 1000 }, replaced: !inBlock }
    : c.ended === false
      ? { step: "still there", tx: s.tx, by: c.by!, block: c.block! }
      : { step: "not confirmed", tx: s.tx, block, why: c.failed.map((f) => `${f.source}: ${f.error}`).join("; ") || "no independent provider is known", replaced: !inBlock };
  on(out);
  return out;
}
