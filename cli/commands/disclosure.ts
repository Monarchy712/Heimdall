import { isAddress, keccak256, parseEventLogs, toHex, type Address } from "viem";
import { addCall, allowAll, cancelCall, closeCall, discloseCall, openCall, type Call } from "../core/calls.js";
import { blocksAt, choose } from "../core/choose.js";
import { checkDisclosure, expiriesToDate, readDisclosure, refuseKnown, type Disclosure, type DisclosureCheck } from "../core/disclosure.js";
import { low, toEvent, type Addr } from "../core/events.js";
import { reduce, type State } from "../core/reducer.js";
import { readTape, type Meta } from "../core/tape.js";
import { DISCLOSURE_ABI, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { canonicalHash } from "../lib/canonical.js";
import { deployments, type Deployment } from "../lib/deployments.js";
import { UsageError } from "../lib/env.js";
import * as live from "../lib/live.js";
import { log } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { checkSources, healthy, type Source } from "../lib/sources.js";
import { slim, type SlimLog } from "../lib/windows.js";
import { VERSION } from "../version.js";
import { eventsSince } from "./tape.js";

/** Local limit: 123 amounts in one transaction. 100 leaves room (test/ScopedDisclosureLimits.t.sol, GATE3.md). */
export const BATCH = 100;

export function contractInUse(): Deployment {
  const d = deployments().ScopedDisclosure;
  if (!d) throw new UsageError("ScopedDisclosure is not deployed; run: npm run heimdall -- disclosure deploy");
  return d;
}

/** The contract at `address`, which must be one of ours: the current one, or an earlier version whose evidence stays valid. */
export function contractAt(address?: string): Deployment {
  if (!address) return contractInUse();
  const d = Object.entries(deployments()).find(([k, v]) => k.startsWith("ScopedDisclosure") && low(v.address) === low(address))?.[1];
  if (!d) throw new UsageError(`${address} is not a ScopedDisclosure of this project (data/deployments.json)`);
  return d;
}

/** Everything that happened up to the finalized head: the tape, plus the events since. */
export interface History {
  source: Source;
  state: State;
  meta: Meta;
  block: number;
  timestamp: number;
}
export async function history(all: Source[]): Promise<History> {
  const source = healthy(await checkSources(all), true);
  const tape = readTape();
  const more = await eventsSince(tape, source);
  const state = reduce([...tape.logs, ...more.logs].map(toEvent), more.block);
  if (state.problems[0]) throw new Error(`the event list is not a possible history: ${state.problems[0].event}`);
  return { source, state, meta: more.meta, block: more.block, timestamp: more.timestamp };
}

const expiryBlocks = (h: History, auditor: Addr) => blocksAt(expiriesToDate(h.state, { auditor }, h.timestamp), async (b) => Number((await h.source.rpc.getBlockHeader(BigInt(b))).timestamp), Number(CHAIN.aclDeployBlock), h.block);

async function eventsOf(s: Source, c: Deployment, id: bigint, to: number): Promise<SlimLog[]> {
  const out: SlimLog[] = [];
  const step = Number(s.window);
  for (let f = c.block; f <= to; f += step) out.push(...(await s.rpc.getLogs({ address: c.address, topics: [[TOPIC.OPENED, TOPIC.ADDED, TOPIC.CLOSED, TOPIC.CANCELLED], toHex(id, { size: 32 })] }, BigInt(f), BigInt(Math.min(to, f + step - 1)))).map(slim));
  return out;
}

export interface DisclosureReport extends DisclosureCheck {
  tool: string;
  asOf: { chainId: number; block: number; timestamp: number };
  disclosure: Disclosure;
  hashes: { report: Hex };
}

export async function check(id: string, all: Source[], h?: History, contract?: string): Promise<DisclosureReport> {
  if (!/^[1-9]\d*$/.test(id)) throw new UsageError("the disclosure ID must be a whole number from 1");
  const c = contractAt(contract);
  const at = h ?? (await history(all));
  const code = await at.source.rpc.getCode(c.address, BigInt(at.block));
  if (keccak256(code) !== c.codeHash) throw new Error(`the code at ${c.address} is not this repository's ScopedDisclosure`);
  const d = readDisclosure(await eventsOf(at.source, c, BigInt(id), at.block), c.address, BigInt(id));
  if (!d) throw new UsageError(`there is no disclosure ${id} up to block ${at.block}`);
  const report = { tool: `heimdall-fhe ${VERSION}`, asOf: { chainId: 97, block: at.block, timestamp: at.timestamp }, disclosure: d, ...checkDisclosure(at.state, d, at.timestamp, at.meta, await expiryBlocks(at, d.auditor)) };
  return { ...report, hashes: { report: canonicalHash(report) } };
}

export interface CreateOptions {
  /** name of the test wallet that is the holder */
  as: string;
  auditor: string;
  token: string;
  direction: "in" | "out";
  from: number;
  to: number;
  label: string;
  batch?: number;
  /** continue this unfinished disclosure instead of opening a new one */
  resume?: string;
  /** open, add and close one by one, also when everything fits in one transaction */
  steps?: boolean;
  /** go on although the auditor can or could read some of the payments */
  allowKnownPayments?: boolean;
}
type Sent = { tx: Hex; gas: bigint };
export interface Created {
  id: string;
  contract: Address;
  amounts: number;
  /** how many transactions the holder confirmed */
  transactions: number;
  allowTxs: (Sent & { amounts: number })[];
  /** set when everything after the grants was one transaction */
  discloseTx: Sent | null;
  openTx: Sent | null;
  addTxs: (Sent & { amounts: number })[];
  closeTx: Sent | null;
  total: Hex;
  /** the running total after each batch; empty when it was one transaction */
  running: Hex[];
  closedInBlock: number;
}

const parts = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/**
 * Disclose exactly these amounts. Up to one batch takes two transactions: the grants, then `disclose`. More amounts, or
 * an unfinished disclosure, go step by step. `create` finds the amounts; tests pass their own.
 */
export async function disclose(o: CreateOptions, amounts: Hex[]): Promise<Created> {
  const sd = contractInUse().address as Address;
  const batch = o.batch ?? BATCH;
  const send = async (c: Call) => {
    log("disclosure.send", { text: c.text });
    return live.send(o.as, c.to, c.data);
  };
  const sent = (r: Awaited<ReturnType<typeof send>>): Sent => ({ tx: r.transactionHash, gas: r.gasUsed });
  const stored = (id: bigint, blockNumber?: bigint) => live.pub().readContract({ address: sd, abi: DISCLOSURE_ABI, functionName: "disclosures", args: [id], ...(blockNumber ? { blockNumber } : {}) });

  const allowTxs: Created["allowTxs"] = [];
  const has = await Promise.all(amounts.map((h) => live.allowed(h, sd)));
  for (const p of parts(amounts.filter((_, i) => !has[i]), batch)) allowTxs.push({ ...sent(await send(allowAll(p, sd))), amounts: p.length });

  const addTxs: Created["addTxs"] = [];
  const running: Hex[] = [];
  let discloseTx: Sent | null = null;
  let openTx: Sent | null = null;
  let closeTx: Sent | null = null;
  let last;
  if (!o.resume && !o.steps && amounts.length <= batch) {
    last = await send(discloseCall(sd, o, amounts));
    discloseTx = sent(last);
  } else {
    let id: bigint;
    if (o.resume) id = BigInt(o.resume);
    else {
      const r = await send(openCall(sd, o));
      id = parseEventLogs({ abi: DISCLOSURE_ABI, logs: r.logs, eventName: "Opened" })[0]!.args.id;
      openTx = sent(r);
    }
    for (const p of parts(amounts, batch)) {
      const r = await send(addCall(sd, id, p));
      addTxs.push({ ...sent(r), amounts: p.length });
      // Read the running total at the block of the transaction, so that a node that lags cannot give an older one.
      running.push((await stored(id, r.blockNumber))[6]);
    }
    last = await send(closeCall(sd, id));
    closeTx = sent(last);
  }
  const closed = parseEventLogs({ abi: DISCLOSURE_ABI, logs: last.logs, eventName: "Closed" })[0]!.args;
  await live.settled(async () => (await stored(closed.id))[2], true);
  const transactions = allowTxs.length + addTxs.length + [discloseTx, openTx, closeTx].filter(Boolean).length;
  return { id: String(closed.id), contract: sd, amounts: amounts.length, transactions, allowTxs, discloseTx, openTx, addTxs, closeTx, total: closed.total, running, closedInBlock: Number(last.blockNumber) };
}

/** Give up an unfinished disclosure. Its amounts can be used again for the same auditor. */
export async function cancel(id: string, as: string): Promise<Sent & { id: string; contract: Address }> {
  if (!/^[1-9]\d*$/.test(id)) throw new UsageError("the disclosure ID must be a whole number from 1");
  const sd = contractInUse().address as Address;
  const d = await live.pub().readContract({ address: sd, abi: DISCLOSURE_ABI, functionName: "disclosures", args: [BigInt(id)] });
  if (low(d[0]) !== low(live.addressOf(as))) throw new UsageError(`disclosure ${id} does not belong to ${as}`);
  if (d[2]) throw new UsageError(`disclosure ${id} is closed: the auditor has the total, and nobody can take it back`);
  if (d[3]) throw new UsageError(`disclosure ${id} is already cancelled`);
  const c = cancelCall(sd, BigInt(id));
  const r = await live.send(as, c.to, c.data);
  return { id, contract: sd, tx: r.transactionHash, gas: r.gasUsed };
}

/** Find every payment in the period on chain, then disclose their total. Mints and burns are left out. */
export async function create(o: CreateOptions, all: Source[]): Promise<Created> {
  for (const [name, a] of [["auditor", o.auditor], ["token", o.token]] as const) if (!isAddress(a, { strict: false })) throw new UsageError(`the ${name} must be an address`);
  if (!Number.isInteger(o.from) || !Number.isInteger(o.to) || o.from > o.to) throw new UsageError("--from and --to must be block numbers, in that order");
  if (new TextEncoder().encode(o.label).length > 32) throw new UsageError("the label can be at most 32 bytes. It is public");
  const holder = low(live.addressOf(o.as)) as Addr;
  const h = await history(all);
  if (o.to > h.block) throw new UsageError(`block ${o.to} is not final yet (finalized: ${h.block})`);
  const auditor = low(o.auditor);
  const pick = choose(h.state, { holder, auditor, token: low(o.token), direction: o.direction, from: o.from, to: o.to }, h.timestamp, h.meta, new Map(), await expiryBlocks(h, auditor));
  // Payments that the auditor may know can be let through with a flag, and an unfinished disclosure holds some already.
  // Everything else would fail in the contract, or give a wrong total.
  if (pick.problem && pick.problem.code !== "known") throw new UsageError(pick.problem.text);
  if (pick.since && !o.allowKnownPayments) log("disclosure.since", { text: `The auditor cannot know the ${pick.since.payments} payments since block ${pick.since.from}: --from ${pick.since.from} --to ${pick.since.to}` });
  refuseKnown(pick.knows.warnings, pick.knows.known.length, !!o.allowKnownPayments);
  let { amounts } = pick;
  if (o.resume) {
    const c = contractInUse();
    const d = readDisclosure(await eventsOf(h.source, c, BigInt(o.resume), h.block), c.address, BigInt(o.resume));
    if (!d || d.holder !== holder || d.closed || d.cancelled) throw new UsageError(`disclosure ${o.resume} is not an open one of ${o.as}`);
    if (d.auditor !== low(o.auditor) || d.token !== low(o.token) || d.direction !== o.direction || d.firstBlock !== o.from || d.lastBlock !== o.to) throw new UsageError(`disclosure ${o.resume} was opened for another auditor, token, direction or period`);
    amounts = amounts.filter((a) => !d.amounts.includes(a));
  }
  return disclose(o, amounts);
}
