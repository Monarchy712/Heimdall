import { decodeFunctionResult, encodeFunctionData, type Abi, type Address } from "viem";
import { low, toEvent, type Addr } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { afterText, fixPlan, refuseFix, type Finding, type Plan } from "../core/fix.js";
import { reduce } from "../core/reducer.js";
import { builders, readTape } from "../core/tape.js";
import { ACL_ABI, OBSERVER_ABI, TOKEN_ABI_V1, TOKEN_ABI_V2, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { UsageError } from "../lib/env.js";
import * as live from "../lib/live.js";
import { errorMessage, log } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { publicSources, type Source } from "../lib/sources.js";
import { VERSION } from "../version.js";
import { history, type History } from "./disclosure.js";
import { requireAddress } from "./scan.js";

const topic = (a: string): Hex => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;

export interface PlanReport extends Plan {
  tool: string;
  asOf: { chainId: number; block: number; timestamp: number };
}
const planAt = (address: string, h: Pick<History, "state" | "meta" | "block" | "timestamp">): PlanReport => ({
  tool: `heimdall-fhe ${VERSION}`,
  asOf: { chainId: CHAIN.id, block: h.block, timestamp: h.timestamp },
  ...fixPlan(exposure(h.state, address, h.timestamp, h.meta)),
});

/** What can be done about each finding. From the saved history, or with `live` up to the finalized block. */
export async function plan(address: string, all: Source[] | null): Promise<PlanReport> {
  requireAddress(address);
  if (all) return planAt(address, await history(all));
  const t = readTape();
  return planAt(address, { state: reduce(t.logs.map(toEvent), t.manifest.pinned.block), meta: t.meta, block: t.manifest.pinned.block, timestamp: t.manifest.pinned.timestamp });
}

/** The view call that says whether a permission is still there. */
export interface Question {
  to: Address;
  data: Hex;
  active: (answer: Hex, timestamp: bigint) => boolean;
}
type View = { abi: Abi; functionName: string; args: readonly unknown[] };
export function questionFor(f: Finding, holder: Addr): Question {
  const call = f.call;
  if (!call) throw new UsageError(`nothing can be sent for this finding: ${f.group}`);
  const ask = (v: View, active: (x: unknown, timestamp: bigint) => boolean): Question => ({
    to: call.to,
    data: encodeFunctionData(v as never),
    active: (answer, timestamp) => active(decodeFunctionResult({ abi: v.abi, functionName: v.functionName, data: answer } as never), timestamp),
  });
  const at = (n: number) => `0x${call.data.slice(10 + 64 * n + 24, 10 + 64 * (n + 1))}` as Address;
  if (low(call.to) === low(CHAIN.acl)) return ask({ abi: ACL_ABI as Abi, functionName: "getUserDecryptionDelegationExpirationDate", args: [holder, at(0), at(1)] }, (x, now) => (x as bigint) > now);
  if (call.data.startsWith(selector(OBSERVER_ABI as Abi, "setObserver"))) return ask({ abi: OBSERVER_ABI as Abi, functionName: "observer", args: [holder] }, (x) => low(x as string) === low(f.account));
  const v2 = call.data.startsWith(selector(TOKEN_ABI_V2 as Abi, "setOperator"));
  return ask({ abi: (v2 ? TOKEN_ABI_V2 : TOKEN_ABI_V1) as Abi, functionName: "isOperator", args: [holder, f.account] }, (x) => (v2 ? (x as [boolean, Hex])[0] : (x as boolean)));
}
const selector = (abi: Abi, functionName: string) => {
  const args = { setObserver: [CHAIN.acl, CHAIN.acl], setOperator: abi === (TOKEN_ABI_V2 as Abi) ? [CHAIN.acl, 0, topic("0x0"), "0x"] : [CHAIN.acl, 0] }[functionName]!;
  return encodeFunctionData({ abi, functionName, args } as never).slice(0, 10);
};

export interface Confirmation {
  /** the provider that answered, which did not build the saved history; null when none did */
  by: string | null;
  block: number | null;
  ended: boolean | null;
  failed: { source: string; error: string }[];
}
/**
 * Ask providers that did not build the tape whether the permission is over, at `block` or later. The tape's builder is
 * never asked: it must not confirm its own work. The first one that answers decides.
 */
export async function confirmEnded(q: Question, sources: Source[], notAsked: string[], block: number, wait = 20_000): Promise<Confirmation> {
  const failed: Confirmation["failed"] = [];
  for (const s of sources.filter((x) => !notAsked.includes(x.name))) {
    try {
      const until = Date.now() + wait;
      let head = await s.rpc.blockNumber("latest");
      while (head < BigInt(block)) {
        if (Date.now() > until) throw new Error(`it is only at block ${head}`);
        await live.sleep(500);
        head = await s.rpc.blockNumber("latest");
      }
      const [answer, header] = [await s.rpc.call(q.to, q.data, head), await s.rpc.getBlockHeader(head)];
      return { by: s.name, block: Number(head), ended: !q.active(answer, header.timestamp), failed };
    } catch (e) {
      failed.push({ source: s.name, error: errorMessage(e).slice(0, 200) });
    }
  }
  return { by: null, block: null, ended: null, failed };
}

export interface ApplyReport {
  tool: string;
  holder: Addr;
  finding: Finding;
  result: "ENDED" | "NOT CONFIRMED";
  tx: Hex;
  block: number;
  gas: bigint;
  /** from sending to the receipt, and to the independent answer */
  seconds: { receipt: number; confirmed: number };
  confirmation: Confirmation;
  /** from a new scan that includes the fix; null when it was not confirmed */
  after: { block: number; still: string[] } | null;
  conclusion: string;
}

/**
 * Send one fix from a test wallet, and say that it worked only after an independent provider says so. `onReceipt` starts
 * as soon as the transaction is in a block, with a clock that began when it was sent.
 */
export async function apply(address: string, id: string, as: string, all: Source[], onReceipt?: (seconds: () => number) => void): Promise<ApplyReport> {
  requireAddress(address);
  const h = await history(all);
  const holder = low(address);
  const f = planAt(address, h).findings.find((x) => x.id === id);
  const signer = live.addressOf(as);
  const pub = live.pub();
  const [chainId, latest, confirmedNonce, pendingNonce] = await Promise.all([pub.getChainId(), pub.getBlock({ blockTag: "latest" }), pub.getTransactionCount({ address: signer, blockTag: "latest" }), pub.getTransactionCount({ address: signer, blockTag: "pending" })]);
  const q = f?.call ? questionFor(f, holder) : null;
  const active = q ? q.active((await pub.call({ to: q.to, data: q.data })).data!, latest.timestamp) : false;
  const refusal = refuseFix(f, address, { chainId, signer, block: Number(latest.number), active, changedInBlock: f ? await lastChange(h, holder, f, Number(latest.number)) : null, pending: pendingNonce - confirmedNonce });
  if (refusal) throw new UsageError(refusal);

  const started = Date.now();
  const since = () => (Date.now() - started) / 1000;
  const r = await live.send(as, f!.call!.to, f!.call!.data);
  const receipt = since();
  onReceipt?.(since);
  log("fix.sent", { tx: r.transactionHash, block: String(r.blockNumber) });
  const block = Number(r.blockNumber);
  const confirmation = await confirmEnded(q!, [...publicSources(), ...all], builders(readTape().manifest), block);
  const report = { tool: `heimdall-fhe ${VERSION}`, holder, finding: f!, tx: r.transactionHash, block, gas: r.gasUsed, seconds: { receipt, confirmed: since() }, confirmation };
  if (confirmation.ended === false) throw new Error(`${confirmation.by} says at block ${confirmation.block} that the permission is still there, although ${r.transactionHash} was accepted`);
  if (!confirmation.by) return { ...report, result: "NOT CONFIRMED", after: null, conclusion: `NOT CONFIRMED: the transaction is in block ${block}, but no provider other than the one that built the history answered. Run the scan again later.` };

  // What the account can still do comes from a new scan that includes the fix, not from a prediction.
  let now = await history(all);
  for (let i = 0; now.block < block && i < 20; i++) {
    await live.sleep(1_000);
    now = await history(all);
  }
  if (now.block < block) throw new Error(`block ${block} is not final after 20 s`);
  const e = exposure(now.state, address, now.timestamp, now.meta);
  if (fixPlan(e).findings.some((x) => x.id === id)) throw new Error("the new scan still has this finding, although the chain says that the permission is over");
  const { still, text } = afterText(f!, e);
  return { ...report, result: "ENDED", after: { block: now.block, still }, conclusion: `Ended in block ${block}. Confirmed by ${confirmation.by}, which did not build the history. ${text}` };
}

/** The last block in which this delegation changed. Other fixes have no such rule. */
async function lastChange(h: History, holder: Addr, f: Finding, latest: number): Promise<number | null> {
  if (!f.call || low(f.call.to) !== low(CHAIN.acl)) return null;
  const known = [...h.state.delegations.values()].filter((d) => d.delegator === holder && d.delegate === low(f.account)).map((d) => d.pos.block);
  const fresh = latest > h.block ? await h.source.rpc.getLogs({ address: CHAIN.acl, topics: [[TOPIC.DELEGATED, TOPIC.REVOKED], topic(holder), topic(f.account)] }, BigInt(h.block + 1), BigInt(latest)) : [];
  return Math.max(0, ...known, ...fresh.map((l) => Number(l.blockNumber))) || null;
}
