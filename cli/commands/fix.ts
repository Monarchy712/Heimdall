import { confirmEnded, knownChange, lookNow, type Confirmation } from "../core/ask.js";
import { low, toEvent, type Addr } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { afterText, fixPlan, refuseFix, type Finding, type Plan } from "../core/fix.js";
import { reduce } from "../core/reducer.js";
import { builders, readTape } from "../core/tape.js";
import { CHAIN } from "../lib/chains.js";
import { UsageError } from "../lib/env.js";
import * as live from "../lib/live.js";
import { errorMessage, log } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { publicSources, sameProvider, type Source } from "../lib/sources.js";
import { VERSION } from "../version.js";
import { history, type History } from "./disclosure.js";
import { requireAddress } from "./scan.js";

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
  /** from a new scan that includes the fix; null when it was not confirmed, or when no provider answered */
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
  const { rpc } = h.source;
  const refusal = refuseFix(f, address, await lookNow(rpc, f, signer, await rpc.chainId(), { known: knownChange(h.state, holder, f), upTo: h.block }));
  if (refusal) throw new UsageError(refusal);

  const started = Date.now();
  const since = () => (Date.now() - started) / 1000;
  const r = await live.send(as, f!.call!.to, f!.call!.data);
  const receipt = since();
  onReceipt?.(since);
  log("fix.sent", { tx: r.transactionHash, block: String(r.blockNumber) });
  const block = Number(r.blockNumber);
  const [others, told] = [[...publicSources(), ...all], [...builders(readTape().manifest), h.source.name]];
  const confirmation = await confirmEnded(f!.ask[0]!, others.filter((s) => !told.some((x) => sameProvider(x, s.name))), told, block);
  const report = { tool: `heimdall-fhe ${VERSION}`, holder, finding: f!, tx: r.transactionHash, block, gas: r.gasUsed, seconds: { receipt, confirmed: since() }, confirmation };
  if (confirmation.ended === false) throw new Error(`${confirmation.by} says at block ${confirmation.block} that the permission is still there, although ${r.transactionHash} was accepted`);
  if (!confirmation.by) return { ...report, result: "NOT CONFIRMED", after: null, conclusion: `NOT CONFIRMED: the transaction is in block ${block}, but no provider other than the one that built the history answered. Run the scan again later.` };

  // What the account can still do comes from a new scan that includes the fix, not from a prediction. If no provider answers
  // now, the permission is still over, and the report has to say so (P7-F).
  const read = async () => {
    let now = await history(all);
    for (let i = 0; now.block < block && i < 20; i++) {
      await live.sleep(1_000);
      now = await history(all);
    }
    if (now.block < block) throw new Error(`block ${block} is not final after 20 s`);
    return now;
  };
  const now = await read().catch((e: unknown) => void log("fix.noNewReading", { reason: errorMessage(e).slice(0, 200) }));
  const ended = `Ended in block ${block}. Confirmed by ${confirmation.by}, which did not build the history.`;
  if (!now) return { ...report, result: "ENDED", after: null, conclusion: `${ended} The new reading failed, so what the account can still do is not known. Run the scan again later.` };
  const e = exposure(now.state, address, now.timestamp, now.meta);
  if (fixPlan(e).findings.some((x) => x.id === id)) throw new Error("the new scan still has this finding, although the chain says that the permission is over");
  const { still, text } = afterText(f!, e);
  return { ...report, result: "ENDED", after: { block: now.block, still }, conclusion: `${ended} ${text}` };
}
