import { toEvent, type Addr } from "../core/events.js";
import { exposure, type Count, type Exposure, type Kind } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { readTape, type Tape } from "../core/tape.js";
import { canonicalHash } from "../lib/canonical.js";
import { readLabels, type Labels } from "../lib/labels.js";
import type { Hex } from "../lib/rpc.js";
import { VERSION } from "../version.js";
import { basis, type Basis } from "./scan.js";

/** One number, and which accounts are behind it. */
export interface Metric {
  /** wallets it is true for */
  wallets: number;
  share: string;
  /** different accounts behind it */
  accounts: { wallets: number; contracts: number };
  /** wallets where all these accounts are wallets, all are contracts, or there are some of each */
  behind: { onlyWallets: number; onlyContracts: number; both: number };
  /** the five accounts that touch the most wallets, and in how many of those the account is the only one */
  top: { account: Addr; kind: Kind; wallets: number; onlyOneIn: number }[];
  /** wallets whose only such account is one of the four that are most often the only one */
  onlyFromTheTopFour: { accounts: number; wallets: number };
}
type Name = "activeOperator" | "operatorWithoutExpiry" | "activeDelegate" | "readerOfTransfersOrBalances" | "readerOfTheCurrentBalance";

export interface StatsReport {
  tool: string;
  data: string;
  asOf: Basis;
  /** wallets with at least one transfer amount or balance of a confidential token, contracts and our own left out */
  wallets: number;
  /** a reader is an account to review that can read at least one transfer or balance, old or current */
  with: Record<Name, Metric>;
  /**
   * Readers that put the token into the contract that paid the wallet, before the payment. `onlyReaders`: wallets where
   * every reader is one. `alsoOthers`: wallets with one and with another reader.
   */
  probablePayers: { onlyReaders: number; alsoOthers: number; accounts: number };
  leftOut: { ourOwn: number; contracts: number };
  conclusion: string;
  hashes: { report: Hex };
}

type Seen = { account: Addr; kind: Kind }[];
const n = (x: number) => x.toLocaleString("en-US");
const percent = (x: number, of: number) => `${((100 * x) / Math.max(1, of)).toFixed(1)}%`;

function metric(perWallet: Seen[], wallets: number): Metric {
  const m = new Map<Addr, Metric["top"][number]>();
  const behind = { onlyWallets: 0, onlyContracts: 0, both: 0 };
  for (const seen of perWallet) {
    const kinds = new Set(seen.map((x) => x.kind));
    behind[kinds.size === 2 ? "both" : kinds.has("contract") ? "onlyContracts" : "onlyWallets"]++;
    const accounts = new Map(seen.map((x) => [x.account, x.kind]));
    for (const [account, kind] of accounts) {
      const t = m.get(account) ?? { account, kind, wallets: 0, onlyOneIn: 0 };
      t.wallets++;
      if (accounts.size === 1) t.onlyOneIn++;
      m.set(account, t);
    }
  }
  const by = (k: "wallets" | "onlyOneIn") => [...m.values()].sort((x, y) => y[k] - x[k] || (x.account < y.account ? -1 : 1));
  const four = by("onlyOneIn").slice(0, 4).filter((x) => x.onlyOneIn);
  return {
    wallets: perWallet.length,
    share: percent(perWallet.length, wallets),
    accounts: { wallets: by("wallets").filter((x) => x.kind === "wallet").length, contracts: by("wallets").filter((x) => x.kind === "contract").length },
    behind,
    top: by("wallets").slice(0, 5),
    onlyFromTheTopFour: { accounts: four.length, wallets: four.reduce((s, x) => s + x.onlyOneIn, 0) },
  };
}

/** How common each kind of exposure is, over every wallet in the tape, and how concentrated. No RPC. */
export function stats(tape: Tape = readTape(), labels: Labels = readLabels()): StatsReport {
  const state = reduce(tape.logs.map(toEvent), tape.manifest.pinned.block);
  const contracts = new Set<Addr>(tape.meta.contracts);
  const seen: Record<Name, Seen[]> = { activeOperator: [], operatorWithoutExpiry: [], activeDelegate: [], readerOfTransfersOrBalances: [], readerOfTheCurrentBalance: [] };
  const payers = { onlyReaders: 0, alsoOthers: 0, accounts: new Set<Addr>() };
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
      const add = (name: Name, xs: Seen) => void (xs.length && seen[name].push(xs));
      add("activeOperator", e.canMove);
      add("operatorWithoutExpiry", e.canMove.filter((m) => m.until === "no expiry"));
      add("activeDelegate", e.delegates);
      const readers = readersOf(e);
      add("readerOfTransfersOrBalances", readers);
      add("readerOfTheCurrentBalance", readers.filter((r) => r.current));
      const p = readers.filter((r) => r.payer);
      if (p.length) payers[p.length === readers.length ? "onlyReaders" : "alsoOthers"]++;
      for (const r of p) payers.accounts.add(r.account);
    }
  }
  const all = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, metric(v, wallets)])) as Record<Name, Metric>;
  const share = (x: number) => `${n(x)} (${percent(x, wallets)})`;
  const r = all.readerOfTransfersOrBalances;
  /** The sentence that must follow a share: how much of it comes from very few accounts. */
  const few = (m: Metric, of: string) => (m.onlyFromTheTopFour.wallets ? ` In ${n(m.onlyFromTheTopFour.wallets)} of these ${n(m.wallets)}, the only such ${of} is ${m.onlyFromTheTopFour.accounts === 1 ? "the same account" : `one of the same ${m.onlyFromTheTopFour.accounts} accounts`}.` : "");
  const report: Omit<StatsReport, "hashes"> = {
    tool: `heimdall-fhe ${VERSION}`,
    data: "BNB Chain testnet, chain 97. Test activity, not real money.",
    asOf: basis(tape),
    wallets,
    with: all,
    probablePayers: { onlyReaders: payers.onlyReaders, alsoOthers: payers.alsoOthers, accounts: payers.accounts.size },
    leftOut,
    conclusion: [
      `Testnet data: of ${n(wallets)} wallets with confidential tokens, ${share(all.activeDelegate.wallets)} have an active delegate.`,
      `${share(all.activeOperator.wallets)} have an active operator.${few(all.activeOperator, "operator")}`,
      `${share(all.operatorWithoutExpiry.wallets)} have one with no expiry.${few(all.operatorWithoutExpiry, "operator")}`,
      `An account that needs review can read a transfer or balance of ${share(r.wallets)}.${few(r, "reader")}${payers.onlyReaders ? ` In ${n(payers.onlyReaders)}, every such reader is probably the payer behind an app. Without them, ${share(r.wallets - payers.onlyReaders)} remain.` : ""}`,
      `An account that needs review can read the current balance of ${share(all.readerOfTheCurrentBalance.wallets)}.${few(all.readerOfTheCurrentBalance, "reader")}`,
    ].join(" "),
  };
  return { ...report, hashes: { report: canonicalHash(report) } };
}

/** Every account to review that can read a transfer or balance, and whether being the probable payer explains all of it. */
function readersOf(e: Exposure): (Seen[number] & { current: boolean; payer: boolean })[] {
  const some = (c: Count) => c.amounts + c.balances > 0;
  const out = new Map<Addr, Seen[number] & { current: boolean; payer: boolean }>();
  const add = (account: Addr, kind: Kind, current: boolean, payer: boolean) => {
    const o = out.get(account);
    out.set(account, { account, kind, current: current || !!o?.current, payer: payer && (o?.payer ?? true) });
  };
  for (const r of e.permanentAccess) if (r.level === "REVIEW" && some(r.review)) add(r.account, r.kind, r.currentBalanceOf.length > 0, r.reasons.filter((q) => some(q.count)).every((q) => q.code === "probable-payer"));
  for (const d of [...e.delegates, ...e.delegatesOfOthers, ...e.tokenLevelReaders.flatMap((t) => t.readers)]) if (some(d.count)) add(d.account, d.kind, d.currentBalanceOf.length > 0, false);
  return [...out.values()];
}
