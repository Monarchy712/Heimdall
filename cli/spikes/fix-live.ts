/**
 * P4-C6 and C7, live on chain 97 with RECORDING_1 (a seeded demo treasury). Evidence goes to reports/p4-fix.json.
 *   npx tsx cli/spikes/fix-live.ts before | bookkeeper | adviser | operators | both | replace | after
 * RECORDING_2 is never used, and nothing is ever sent from SHOWCASE.
 */
import { existsSync, readFileSync } from "node:fs";
import { decodeErrorResult, encodeFunctionData, getAddress, parseAbi, parseEther, type Address } from "viem";
import { check, create, history } from "../commands/disclosure.js";
import { apply, plan } from "../commands/fix.js";
import { readSeed } from "../commands/seed.js";
import { toEvent } from "../core/events.js";
import { exposure, values, type Exposure } from "../core/exposure.js";
import { reduce } from "../core/reducer.js";
import { readTape } from "../core/tape.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import { loadDotEnv, redact } from "../lib/env.js";
import { writeJson } from "../lib/files.js";
import * as live from "../lib/live.js";
import { errorMessage } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { sources } from "../lib/sources.js";

const OUT = "reports/p4-fix.json";
const NAME = "RECORDING_1";
loadDotEnv();
const T = readSeed()[NAME]!.address as Address;
const nd = readSeed()[NAME]!.notDecrypted as { handle: Hex; amount: string }[];
const USDC = CHAIN.cUSDCMock as Address;
const GBP = deployments().DemoLimitToken!.address as Address;
const at = live.addressOf;
const load = (): Record<string, any> => (existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: CHAIN.id, treasury: T, note: "seeded demo" });
const save = (step: string, v: Record<string, unknown>) => {
  writeJson(OUT, { ...load(), [step]: v });
  console.log(redact(JSON.stringify({ [step]: v }, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 1)).slice(0, 7_000));
};
const FROM = parseAbi(["function confidentialTransferFrom(address from, address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)"]);
const ONE = 1_000_000n;
/** One token of the treasury to the supplier, moved by an operator. With `gas`, a revert is returned. */
async function move(operator: string, token: Address, gas?: bigint) {
  const e = await live.encrypt(operator, token, [ONE]);
  const r = await live.send(operator, token, encodeFunctionData({ abi: FROM, functionName: "confidentialTransferFrom", args: [T, at("SEED_SUPPLIER"), e.handles[0]!, e.proof] }), 0n, gas);
  return { tx: r.transactionHash, block: Number(r.blockNumber), status: r.status, amount: live.amountsIn(r, token)[0] ?? null };
}
/** Why a transaction reverted: the same call again, one block earlier. */
async function revertReason(hash: Hex): Promise<string> {
  const [t, r] = await Promise.all([live.pub().getTransaction({ hash }), live.pub().getTransactionReceipt({ hash })]);
  try {
    await live.pub().call({ account: t.from, to: t.to!, data: t.input, gas: t.gas, blockNumber: r.blockNumber - 1n });
    return "accepted";
  } catch (e) {
    let c = e as { cause?: unknown; data?: Hex };
    while (c.cause && !c.data) c = c.cause as typeof c;
    if (!c.data) return errorMessage(e).slice(0, 300);
    const d = decodeErrorResult({ abi: parseAbi(["error ERC7984UnauthorizedSpender(address holder, address spender)"]), data: c.data });
    return `${d.errorName}(${d.args.join(", ")})`;
  }
}
const REFUSED = (who: string) => `ERC7984UnauthorizedSpender(${T}, ${at(who)})`;
const idFor = async (who: string, what: RegExp, fresh = false) => {
  const f = (await plan(T, fresh ? sources() : null)).findings.find((x) => x.account === at(who) && x.call && what.test(x.what));
  if (!f) throw new Error(`no finding for ${who}`);
  return f.id;
};
const right = (r: live.Timed<unknown>, p: { amount: string }) => r.ok && String(r.value) === p.amount;
const refusedBySdk = (r: live.Timed<unknown>) => !r.ok && /Delegation|NotEntitled|not.*(delegated|entitled)/i.test(r.error);

/** Reads one payment nobody had decrypted, loses the right, and is refused on another one nobody had decrypted. */
async function delegate(who: string, what: RegExp, first: { handle: Hex; amount: string }, second: { handle: Hex; amount: string }) {
  const [id, request] = [await idFor(who, what), await live.captured(who, first.handle, USDC, { delegator: T })];
  const before = { payment: first, read: request.result };
  if (!right(request.result, first)) return { pass: false, before };
  let asked: Promise<{ sdk: { result: live.Timed<unknown>; at: number }; relayer: { result: Awaited<ReturnType<typeof request.swap>>; at: number } }> | undefined;
  const fix = await apply(T, id, NAME, sources(), (seconds) => {
    asked = Promise.all([
      live.decrypt(who, second.handle, USDC, T).then((result) => ({ result, at: seconds() })),
      request.swap(second.handle, USDC).then((result) => ({ result, at: seconds() })),
    ]).then(([sdk, relayer]) => ({ sdk, relayer }));
  });
  const { sdk, relayer } = (await asked)!;
  return {
    account: at(who),
    before,
    revoke: { tx: fix.tx, block: fix.block, gas: fix.gas, confirmedBy: fix.confirmation.by, confirmedAtBlock: fix.confirmation.block, conclusion: fix.conclusion, still: fix.after?.still },
    after: { payment: second, sdk: sdk.result, relayer: relayer.result },
    secondsFromSending: { inABlock: fix.seconds.receipt, refusedBySdk: sdk.at, refusedByRelayer: relayer.at, confirmedIndependently: fix.seconds.confirmed },
    pass: fix.result === "ENDED" && refusedBySdk(sdk.result) && relayer.result.outcome === "refused",
  };
}

const steps: Record<string, () => Promise<void>> = {
  /** Gas for the operators; one account gets two delegations; both operators move 1 token. */
  async before() {
    for (const who of ["SEED_OPERATOR", "SEED_LIMITED"]) if ((await live.pub().getBalance({ address: at(who) })) < parseEther("0.001")) await live.send("TREASURY", at(who), "0x", parseEther("0.002"));
    const expiry = 2n ** 64n - 1n;
    const given = (await history(sources())).state.delegations.get([T, at("DELEGATE"), USDC].join("|").toLowerCase());
    const two = given?.expiry ? { transactionHash: given.pos.hash } : await live.aclCalls(NAME, [USDC, WILDCARD].map((c) => ({ functionName: "delegateForUserDecryption" as const, args: [at("DELEGATE"), c, expiry] })));
    const done = load().moves as { usd: Awaited<ReturnType<typeof move>>; gbp: Awaited<ReturnType<typeof move>> } | undefined;
    const [usd, gbp] = done ? [done.usd, done.gbp] : await Promise.all([move("SEED_OPERATOR", USDC), move("SEED_LIMITED", GBP)]);
    writeJson(OUT, { ...load(), moves: { usd, gbp } });
    // The supplier received both, so it can say how much moved. An operator gets no lasting access to what it moves.
    const [a, b] = await Promise.all([live.decrypt("SEED_SUPPLIER", usd.amount!, USDC), live.decrypt("SEED_SUPPLIER", gbp.amount!, GBP)]);
    const kept = await Promise.all([live.allowed(usd.amount!, at("SEED_OPERATOR")), live.allowed(gbp.amount!, at("SEED_LIMITED"))]);
    save("before", { operatorsKeepAccessToTheAmount: kept, twoDelegations: { account: at("DELEGATE"), tx: two.transactionHash }, operator: { ...usd, moved: a }, limited: { ...gbp, moved: b }, pass: a.ok && a.value === ONE && b.ok && b.value === ONE });
  },
  bookkeeper: async () => save("bookkeeper", await delegate("SEED_BOOKKEEPER", /on cUSDCMock/, nd[0]!, nd[2]!)),
  adviser: async () => save("adviser", await delegate("SEED_ADVISER", /on every contract/, nd[1]!, nd[3]!)),

  /** The same transfer that worked before now reverts, for the operator with a limit too. */
  async operators() {
    const out: Record<string, unknown> = {};
    for (const [name, who, token] of [["operator", "SEED_OPERATOR", USDC], ["limited", "SEED_LIMITED", GBP]] as const) {
      const fix = await apply(T, await idFor(who, /^Can move/), NAME, sources());
      const again = await move(who, token, 1_500_000n);
      const reason = await revertReason(again.tx);
      out[name] = { account: at(who), revoke: { tx: fix.tx, block: fix.block, gas: fix.gas, confirmedBy: fix.confirmation.by, conclusion: fix.conclusion, still: fix.after?.still }, secondsFromSending: { inABlock: fix.seconds.receipt, confirmedIndependently: fix.seconds.confirmed }, transferAfter: { ...again, reason }, pass: fix.result === "ENDED" && again.status === "reverted" && reason === REFUSED(who) };
    }
    save("operators", { ...out, pass: Object.values(out).every((x) => (x as { pass: boolean }).pass) });
  },

  /** Read again why the two recorded transfers reverted, from the transactions themselves. */
  async reasons() {
    const o = load().operators;
    for (const [name, who] of [["operator", "SEED_OPERATOR"], ["limited", "SEED_LIMITED"]] as const) {
      o[name].transferAfter.reason = await revertReason(o[name].transferAfter.tx);
      o[name].pass = o[name].transferAfter.status === "reverted" && o[name].transferAfter.reason === REFUSED(who);
    }
    o.pass = o.operator.pass && o.limited.pass;
    save("operators", o);
    writeJson(OUT, { ...load(), reasons: { pass: o.pass } });
  },

  /** C3 live: one account with a delegation for one contract and a wildcard. Ending the first does not end its access. */
  async both() {
    const one = await apply(T, await idFor("DELEGATE", /on cUSDCMock/, true), NAME, sources());
    const still = await live.decrypt("DELEGATE", nd[4]!.handle, USDC, T);
    const all = await apply(T, await idFor("DELEGATE", /on every contract/, true), NAME, sources());
    const gone = await live.decrypt("DELEGATE", nd[5]!.handle, USDC, T);
    save("both", { account: at("DELEGATE"), first: { tx: one.tx, conclusion: one.conclusion, still: one.after?.still }, readsAfterTheFirst: { payment: nd[4], ...still }, second: { tx: all.tx, conclusion: all.conclusion, still: all.after?.still }, readsAfterTheSecond: { payment: nd[5], ...gone }, pass: right(still, nd[4]!) && one.after!.still.length === 1 && refusedBySdk(gone) && all.after!.still.length === 0 });
  },

  /** C7: the bookkeeper's broad access is over. It gets one total of new payments instead, and nothing about old ones. */
  async replace() {
    const revoked = load().bookkeeper.revoke.block as number;
    const values = [3_100_000_000n, 875_500_000n, 1_420_000_000n];
    const made = await live.pay("PAYER", USDC, T, values);
    const [from, to] = [made[0]!.block, made.at(-1)!.block];
    while ((await live.pub().getBlock({ blockTag: "finalized" })).number < BigInt(to)) await live.sleep(1_000);
    const auditor = at("SEED_BOOKKEEPER");
    const o = { as: NAME, auditor, token: USDC, direction: "in" as const, label: "new period only" };
    // Control: any period that reaches back before the revoke must be refused, and nothing may be sent.
    const oldFrom = (readSeed()[NAME]!.steps.payments as { block: number }[])[0]!.block;
    const nonce = await live.pub().getTransactionCount({ address: T });
    const refusal = (f: number, t: number) => create({ ...o, from: f, to: t }, sources()).then(() => "ACCEPTED", errorMessage);
    const controls = { before: await refusal(oldFrom, revoked - 1), across: await refusal(oldFrom, to), sent: (await live.pub().getTransactionCount({ address: T })) - nonce };
    const d = await create({ ...o, from, to }, sources());
    await live.settled(() => live.allowed(d.total, auditor), true);
    const total = await live.captured("SEED_BOOKKEEPER", d.total, d.contract, { contracts: [d.contract, USDC] });
    const refusals = await Promise.all(made.flatMap((p) => [[USDC, undefined], [d.contract, undefined], [USDC, T]].map(async ([contract, delegator]) => {
      const sdk = await live.decrypt("SEED_BOOKKEEPER", p.handle, contract as Address, delegator as Address | undefined);
      return { payment: p.handle, contract, asDelegateOf: delegator ?? null, sdk: sdk.ok ? "DECRYPTED" : sdk.error };
    })));
    const relayer = [];
    for (const p of made) relayer.push({ payment: p.handle, ...(await total.swap(p.handle, USDC)) });
    while ((await live.pub().getBlock({ blockTag: "finalized" })).number < BigInt(d.closedInBlock)) await live.sleep(1_000);
    const c = await check(d.id, sources(), await history(sources()));
    const expected = values.reduce((x, y) => x + y, 0n);
    const pass = total.result.ok && String(total.result.value) === String(expected) && d.transactions === 2 && refusals.every((r) => r.sdk !== "DECRYPTED") && relayer.every((r) => r.outcome === "refused") && c.result === "COMPLETE" && !c.warnings.length && /could read 8 of the 8 payments/.test(controls.before) && /could read 8 of the 11 payments/.test(controls.across) && controls.sent === 0;
    save("replace", { revokedInBlock: revoked, newPayments: made, disclosure: { id: d.id, contract: d.contract, transactions: d.transactions, allowTx: d.allowTxs[0]?.tx, discloseTx: d.discloseTx?.tx, total: d.total }, expected, bookkeeperReads: total.result, refusals, relayer, check: { result: c.result, warnings: c.warnings, elsewhere: c.elsewhere, conclusion: c.conclusion }, controls, pass });
  },
};

/** C8: the saved history before and after the fixes. Every difference is listed, and each one must be one we made. */
steps.after = async () => {
  const tape = readTape();
  const events = tape.logs.map(toEvent);
  const oldBlock = 149_964_007; // where the history ended at GATE 3
  const time = Number((await live.pub().getBlock({ blockNumber: BigInt(oldBlock) })).timestamp);
  const old = exposure(reduce(events, oldBlock), T, time, tape.meta);
  const now = exposure(reduce(events, tape.manifest.pinned.block), T, tape.manifest.pinned.timestamp, tape.meta);
  const lines = (e: Exposure) => [
    ...e.canMove.map((m) => `can move ${m.token}: ${m.account}`),
    ...e.delegates.map((d) => `delegate for ${d.scope}: ${d.account}`),
    ...e.tokenLevelReaders.flatMap((t) => t.readers.map((r) => `token-level reader of ${t.symbol}: ${r.account}`)),
    ...e.delegatesOfOthers.map((d) => `delegate of ${d.delegator}: ${d.account}`),
    ...e.permanentAccess.flatMap((r) => [...r.reasons.map((x) => `${x.code}: ${r.account}, ${values(x.count)}`), ...r.roles.map((x) => `${x}: ${r.account}`)]),
    ...e.public.reasons.map((x) => `public: ${x.count}, ${x.text}`),
  ];
  const [a, b] = [lines(old), lines(now)];
  const gone = a.filter((x) => !b.includes(x));
  const added = b.filter((x) => !a.includes(x));
  const expected = {
    gone: [`can move cUSDCMock: ${at("SEED_OPERATOR")}`, `can move demoGBP: ${at("SEED_LIMITED")}`, `delegate for cUSDCMock: ${at("SEED_BOOKKEEPER")}`, `delegate for every contract: ${at("SEED_ADVISER")}`],
    // C7: the disclosure contract reads the three new payments to add them up, and the former delegate gets the total
    added: [`Heimdall's disclosure contract: ${getAddress(deployments().ScopedDisclosure!.address)}`, `the app itself: ${getAddress(deployments().ScopedDisclosure!.address)}`, `the auditor of a total you disclosed: ${at("SEED_BOOKKEEPER")}`],
  };
  const same = (x: string[], y: string[]) => JSON.stringify([...x].sort()) === JSON.stringify([...y].sort());
  save("after", { from: oldBlock, to: tape.manifest.pinned.block, before: old.summary.conclusion, now: now.summary.conclusion, gone, added, expected, endedDelegations: now.notCounted.endedDelegations, pass: same(gone, expected.gone) && same(added, expected.added) });
};

const step = process.argv[2] ?? "";
if (!steps[step]) throw new Error(`usage: fix-live.ts ${Object.keys(steps).join(" | ")}`);
try {
  await steps[step]!();
  process.exitCode = load()[step]?.pass ? 0 : 2;
} catch (e) {
  console.error(redact(`${step} failed: ${errorMessage(e)}`));
  process.exitCode = 2;
}
process.exit();
