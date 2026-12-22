import { describe, low, toEvent, type Addr, type Ev } from "../core/events.js";
import { exposure, ownValues } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { readTape, type Tape } from "../core/tape.js";
import { compareLists, scope, verifyStates, type Checkpoint, type Mismatch } from "../core/verify.js";
import { TOPIC } from "../lib/abi.js";
import { canonicalHash } from "../lib/canonical.js";
import { chainView } from "../lib/chainview.js";
import { CHAIN } from "../lib/chains.js";
import { errorMessage, log } from "../lib/log.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { archiveOf, checkSources, type Source } from "../lib/sources.js";
import { slim, type SlimLog } from "../lib/windows.js";
import { VERSION } from "../version.js";
import { basis, requireAddress, type Basis } from "./scan.js";
import { compareAcl, compareBlocks, compareOperators, compareReceipts } from "./second.js";

export interface VerifyReport {
  tool: string;
  holder: Addr;
  asOf: Basis;
  verdict: "PASS" | "FAIL" | "INCOMPLETE";
  conclusion: string;
  states: { checkpoints: Checkpoint[]; pairs: number; neverGranted: number; answers: number; everyAccount: boolean; accountsEver: number };
  secondPath: {
    aclEvents: number | null;
    operatorEvents: number | null;
    transactions: number | null;
    receiptEvents: number | null;
    blocks: number | null;
    blockEvents: number | null;
    /** checks that no independent provider could answer */
    notChecked: string[];
  };
  mismatches: Mismatch[];
  mismatchCount: number;
  exposureConclusion: string;
  run?: unknown;
  hashes: { report: Hex };
}

export interface VerifyOptions {
  checkpoints?: number;
  everyAccount?: boolean;
  /** blocks to compare through receipts */
  sampleBlocks?: number;
}

/** How many recent blocks every provider keeps state for. */
const RECENT = 8_000;

/** Fixed sample of blocks: half with events, half that the tape calls quiet. */
export function sampleBlocks(logs: SlimLog[], from: number, to: number, n: number): number[] {
  const busy = [...new Set(logs.map((l) => l[0]))];
  const has = new Set(busy);
  const out = new Set<number>();
  const half = Math.floor(n / 2);
  for (let i = 0; i < half; i++) out.add(busy[Math.floor((i * (busy.length - 1)) / Math.max(1, half - 1))]!);
  for (let i = 0; out.size < n && i < 10 * n; i++) {
    const b = from + Math.floor(((to - from) * (i * 7 + 3)) / (10 * n * 7));
    if (!has.has(b)) out.add(b);
  }
  return [...out].sort((a, b) => a - b);
}

/** Look up on chain the event that a mismatch says is missing, so the report can name it exactly. */
async function locate(m: Mismatch, pick: (b: number) => Rpc, logsRpc: Source, tape: SlimLog[], from: number): Promise<string | null> {
  if (!m.find) return null;
  if ("handle" in m.find) {
    const { handle, account } = m.find;
    const view = chainView(pick);
    let lo = from - 1; // not allowed here
    let hi = m.block; // allowed here
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await view.matrix(mid, [handle], [account])).allowed[0]) hi = mid;
      else lo = mid;
    }
    const logs = (await logsRpc.rpc.getLogs({ address: CHAIN.acl, topics: [TOPIC.ALLOWED] }, BigInt(hi), BigInt(hi))).map(slim).map(toEvent);
    const e = logs.find((x) => x.kind === "allow" && x.handle === handle && x.account === account);
    return e ? describe(e) : null;
  }
  const word = (a: Addr): Hex => `0x${a.slice(2).padStart(64, "0")}`;
  const filter = "delegation" in m.find
    ? { address: CHAIN.acl as Hex, topics: [[TOPIC.DELEGATED, TOPIC.REVOKED], word(m.find.delegation.delegator), word(m.find.delegation.delegate)] }
    : { address: m.find.operator.token, topics: [[TOPIC.OPERATOR_V1, TOPIC.OPERATOR_V2], word(m.find.operator.holder), word(m.find.operator.operator)] };
  const theirs: SlimLog[] = [];
  for (let f = from; f <= m.block; f += Number(logsRpc.window)) theirs.push(...(await logsRpc.rpc.getLogs(filter, BigInt(f), BigInt(Math.min(m.block, f + Number(logsRpc.window) - 1)))).map(slim));
  const mine = tape.filter((l) => l[0] <= m.block && l[4] === low(filter.address) && filter.topics[0]!.includes(l[5][0]!) && l[5][1] === filter.topics[1] && l[5][2] === filter.topics[2]);
  return compareLists(mine, theirs, "the chain")[0]?.event ?? null;
}

export async function verify(address: string, all: Source[], o: VerifyOptions = {}, tape: Tape = readTape()): Promise<VerifyReport> {
  requireAddress(address);
  const t0 = Date.now();
  const holder = low(address);
  const from = tape.manifest.fromBlock;
  const to = tape.manifest.pinned.block;
  const archive = archiveOf(await checkSources(all), tape.manifest.builtFrom);
  // The provider that did not build the tape is the independent one. It answers whatever it can.
  const second = all.find((s) => s.name !== tape.manifest.builtFrom);
  const head = Number(await (second ?? archive).rpc.blockNumber("latest"));
  const pick = (b: number): Rpc => (second && b > head - RECENT ? second.rpc : archive.rpc);

  const events: Ev[] = tape.logs.map(toEvent);
  const view = chainView(pick);
  const pinnedHash = (await view.header(to)).hash;
  const states = await verifyStates(events, holder, tape.meta, from, to, view, o);
  const mismatches: Mismatch[] = states.problems.map((p) => ({ check: "event list", block: to, subject: "order and continuity", rebuilt: p.detail, chain: "", event: p.event }));
  if (pinnedHash !== tape.manifest.pinned.hash) mismatches.push({ check: "history", block: to, subject: "pinned block", rebuilt: tape.manifest.pinned.hash, chain: pinnedHash, event: null });
  mismatches.push(...states.mismatches);
  log("verify.states", { holder, checkpoints: states.checkpoints.length, mismatches: states.mismatches.length, seconds: Math.round((Date.now() - t0) / 1000) });

  const final = reduce(events, to);
  const contracts = new Set(tape.meta.contracts);
  const tokens = [...new Set([...ownValues(final, holder, contracts).own.values()].filter((v) => v.type !== "appValues").map((v) => v.token))].sort();
  const txs = new Set<Hex>();
  for (const h of scope(final, holder).handles) for (const g of final.grants.get(h)!.values()) txs.add(g.pos.hash);

  const notChecked: string[] = [];
  const attempt = async <T extends { mismatches: Mismatch[] }>(name: string, f: (s: Source) => Promise<T>): Promise<T | null> => {
    if (!second) {
      notChecked.push(`${name}: only one RPC is configured`);
      return null;
    }
    try {
      const r = await f(second);
      mismatches.push(...r.mismatches);
      log("verify.second", { check: name, mismatches: r.mismatches.length, seconds: Math.round((Date.now() - t0) / 1000) });
      return r;
    } catch (e) {
      log("verify.notChecked", { check: name, reason: errorMessage(e).slice(0, 200) });
      notChecked.push(`${name}: ${errorMessage(e).split("|").at(-1)!.trim().slice(0, 120)}`);
      return null;
    }
  };
  const acl = await attempt("ACL events", (s) => compareAcl(s, tape.logs, from, to));
  const operators = await attempt("operator events", (s) => compareOperators(s, tape.logs, holder, tokens, from, to));
  const receipts = await attempt("transaction receipts", (s) => compareReceipts(s, tape.logs, [...txs].sort()));
  const blocks = await compareBlocks(archive, tape.logs, sampleBlocks(tape.logs, from, to, o.sampleBlocks ?? 20));
  mismatches.push(...blocks.mismatches);
  log("verify.blocks", { blocks: blocks.blocks, events: blocks.events, mismatches: blocks.mismatches.length, seconds: Math.round((Date.now() - t0) / 1000) });

  for (const m of mismatches.filter((x) => x.find && !x.event).slice(0, 5)) m.event = await locate(m, pick, archive, tape.logs, from).catch(() => null);

  const pairs = states.checkpoints.reduce((n, c) => n + c.pairs, 0);
  const answers = states.checkpoints.reduce((n, c) => n + c.pairs + c.handles + c.delegations + c.operators + c.balances + c.other, 0);
  const verdict = mismatches.length ? "FAIL" : notChecked.length ? "INCOMPLETE" : "PASS";
  const n = (x: number) => x.toLocaleString("en-US");
  const conclusion =
    verdict === "FAIL"
      ? `The rebuild does NOT match the chain: ${n(mismatches.length)} mismatch${mismatches.length === 1 ? "" : "es"}. First: ${mismatches[0]!.event ?? `${mismatches[0]!.subject}: rebuilt ${mismatches[0]!.rebuilt}, chain ${mismatches[0]!.chain}`}`
      : `The rebuild matches the chain: ${n(answers)} answers at ${states.checkpoints.length} blocks, 0 mismatches.${verdict === "PASS" ? ` A second provider returned the same ${n(acl!.events)} ACL events.` : ` Not checked: ${notChecked.join("; ")}.`}`;
  const report: Omit<VerifyReport, "hashes"> = {
    tool: `heimdall-fhe ${VERSION}`,
    holder,
    asOf: basis(tape),
    verdict,
    conclusion,
    states: { checkpoints: states.checkpoints, pairs, neverGranted: states.checkpoints.reduce((x, c) => x + c.neverGranted, 0), answers, everyAccount: !!o.everyAccount, accountsEver: states.accountsEver },
    secondPath: { aclEvents: acl?.events ?? null, operatorEvents: operators?.events ?? null, transactions: receipts?.transactions ?? null, receiptEvents: receipts?.events ?? null, blocks: blocks.blocks, blockEvents: blocks.events, notChecked },
    mismatches: mismatches.slice(0, 50),
    mismatchCount: mismatches.length,
    exposureConclusion: exposure(final, holder, tape.manifest.pinned.timestamp, tape.meta).summary.conclusion,
    run: { seconds: Math.round((Date.now() - t0) / 1000), viewCalls: view.calls(), logCalls: (acl?.calls ?? 0) + (operators?.calls ?? 0), receiptCalls: receipts?.calls ?? 0, archive: archive.name, independent: second?.name ?? null, independentCheckpoints: states.checkpoints.filter((c) => second && c.block > head - RECENT).length },
  };
  return { ...report, hashes: { report: canonicalHash(report) } };
}

