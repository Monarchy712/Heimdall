import { toEvent, type Addr } from "../core/events.js";
import { exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { readTape, type Tape } from "../core/tape.js";
import { canonicalHash } from "../lib/canonical.js";
import { readLabels, type Labels } from "../lib/labels.js";
import type { Hex } from "../lib/rpc.js";
import { VERSION } from "../version.js";
import { basis, type Basis } from "./scan.js";

export interface StatsReport {
  tool: string;
  data: string;
  asOf: Basis;
  /** wallets with at least one transfer amount or balance of a confidential token, contracts and our own left out */
  wallets: number;
  with: {
    activeOperator: number;
    operatorWithoutExpiry: number;
    activeDelegate: number;
    /** an account to review can read at least one transfer or balance, old or current */
    readerOfTransfersOrBalances: number;
    readerOfTheCurrentBalance: number;
  };
  leftOut: { ourOwn: number; contracts: number };
  conclusion: string;
  hashes: { report: Hex };
}

/** How common each kind of exposure is, over every wallet in the tape. No RPC. */
export function stats(tape: Tape = readTape(), labels: Labels = readLabels()): StatsReport {
  const state = reduce(tape.logs.map(toEvent), tape.manifest.pinned.block);
  const contracts = new Set<Addr>(tape.meta.contracts);
  const n = { activeOperator: 0, operatorWithoutExpiry: 0, activeDelegate: 0, readerOfTransfersOrBalances: 0, readerOfTheCurrentBalance: 0 };
  const leftOut = { ourOwn: 0, contracts: 0 };
  let wallets = 0;
  for (const a of state.handlesOf.keys()) {
    if (!state.transfers.has(a)) continue;
    const e = exposure(state, a, tape.manifest.pinned.timestamp, tape.meta);
    if (!e.tokens.length) continue;
    if (labels[a]) leftOut.ourOwn++;
    else if (contracts.has(a)) leftOut.contracts++;
    else {
      wallets++;
      if (e.canMove.length) n.activeOperator++;
      if (e.canMove.some((m) => m.until === "no expiry")) n.operatorWithoutExpiry++;
      if (e.delegates.length) n.activeDelegate++;
      if (e.summary.canReadPayments) n.readerOfTransfersOrBalances++;
      if (e.summary.canReadCurrentBalance) n.readerOfTheCurrentBalance++;
    }
  }
  const share = (x: number) => `${x.toLocaleString("en-US")} (${((100 * x) / Math.max(1, wallets)).toFixed(1)}%)`;
  const report: Omit<StatsReport, "hashes"> = {
    tool: `heimdall-fhe ${VERSION}`,
    data: "BNB Chain testnet, chain 97. Test activity, not real money.",
    asOf: basis(tape),
    wallets,
    with: n,
    leftOut,
    conclusion: `Testnet data: of ${wallets.toLocaleString("en-US")} wallets with confidential tokens, ${share(n.activeOperator)} have an active operator, ${share(n.operatorWithoutExpiry)} one with no expiry, ${share(n.activeDelegate)} an active delegate. An account that needs review can read a transfer or balance of ${share(n.readerOfTransfersOrBalances)}, and the current balance of ${share(n.readerOfTheCurrentBalance)}.`,
  };
  return { ...report, hashes: { report: canonicalHash(report) } };
}
