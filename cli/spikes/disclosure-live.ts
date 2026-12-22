/**
 * P4-B3 and B4, live on chain 97 with version 2 of the contract. Evidence goes to reports/p4-disclosure.json.
 *   npx tsx cli/spikes/disclosure-live.ts limits | oneTransaction | cancel | refuse | check
 * The payments are those of GATE 3 (reports/p3-disclosure.json, made by this script at commit a598b80).
 */
import { existsSync, readFileSync } from "node:fs";
import { encodeFunctionData, parseAbi, parseEventLogs, stringToHex, toFunctionSelector, type Address } from "viem";
import { cancel, check, contractInUse, create, history } from "../commands/disclosure.js";
import { initWallets } from "../commands/wallets.js";
import { addCall, openCall } from "../core/calls.js";
import { DISCLOSURE_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import { loadDotEnv, redact } from "../lib/env.js";
import { writeJson } from "../lib/files.js";
import * as live from "../lib/live.js";
import { errorMessage } from "../lib/log.js";
import type { Hex } from "../lib/rpc.js";
import { sources } from "../lib/sources.js";

const OUT = "reports/p4-disclosure.json";
const TOKEN = CHAIN.cUSDCMock as Address;
loadDotEnv();
/** A holder and an auditor that no earlier test has touched. */
initWallets(".env", ["BOOKS", "REVIEWER", "REVIEWER2", "REVIEWER3", "REVIEWER4"]);
const at = live.addressOf;
const sd = () => contractInUse().address as Address;
const load = (): Record<string, any> => (existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { chainId: CHAIN.id });
const save = (step: string, v: unknown) => {
  writeJson(OUT, { ...load(), [step]: v });
  console.log(redact(JSON.stringify({ [step]: v }, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 1)).slice(0, 6_000));
};
const need = (step: string) => load()[step] ?? (() => { throw new Error(`run "${step}" first`); })();
const LIMITS = parseAbi(["error HCUTransactionLimitExceeded()", "error HCUTransactionDepthLimitExceeded()", "error HCUBlockLimitExceeded()"]);
const abi = [...DISCLOSURE_ABI, ...LIMITS];
const add = (id: bigint, amounts: Hex[]) => encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "add", args: [id, amounts] });
/** The name of the error a call would revert with, or "ACCEPTED". */
async function refusal(from: string, functionName: string, args: readonly unknown[]): Promise<string> {
  try {
    await live.pub().simulateContract({ address: sd(), abi, functionName, args, account: at(from) } as never);
    return "ACCEPTED";
  } catch (e) {
    const text = JSON.stringify(e, (_k, x) => (typeof x === "bigint" ? String(x) : x)) + String(e) + String((e as { cause?: unknown }).cause);
    const known = abi.filter((x) => x.type === "error").map((x) => [toFunctionSelector(`${x.name}(${x.inputs.map((i) => i.type).join()})`), x.name] as const);
    return known.find(([selector, name]) => text.includes(selector) || text.includes(`${name}(`))?.[1] ?? errorMessage(e).slice(0, 200);
  }
}

async function open(from: string, auditor: Address, label: string): Promise<bigint> {
  const now = await live.pub().getBlockNumber();
  const r = await live.send(from, sd(), encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "open", args: [auditor, TOKEN, 0, now - 1_000n, now - 1n, stringToHex(label, { size: 32 })] }));
  return parseEventLogs({ abi: DISCLOSURE_ABI, logs: r.logs, eventName: "Opened" })[0]!.args.id;
}

const gate3 = JSON.parse(readFileSync("reports/p3-disclosure.json", "utf8")) as { setup: { payments: { handle: Hex; block: number; amount: string }[] }; refuse: { freshPayment: { handle: Hex } } };
const payments = gate3.setup.payments;
const fresh = gate3.refuse.freshPayment.handle;
const period = { from: payments[0]!.block, to: payments.at(-1)!.block, expected: payments.reduce((n, p) => n + BigInt(p.amount), 0n) };
const scope = { token: TOKEN, direction: "in" as const, from: period.from, to: period.to, label: "P4" };
const discloseArgs = (auditor: Address, amounts: Hex[]) => [auditor, TOKEN, 0, BigInt(period.from), BigInt(period.to), stringToHex("P4", { size: 32 }), amounts] as const;
type Target = { what: string; handle: Hex; contract: Address };
/** Ask for each value through the SDK, and from the relayer directly with a signed request that is known to work. */
async function refused(name: string, swap: Awaited<ReturnType<typeof live.captured>>["swap"], targets: Target[]) {
  const out = [];
  for (const t of targets) {
    const [sdk, relayer, onChain] = await Promise.all([live.decrypt(name, t.handle, t.contract), swap(t.handle, t.contract), live.allowed(t.handle, at(name))]);
    out.push({ who: name, ...t, sdk: sdk.ok ? "DECRYPTED" : sdk.error, relayer, allowedOnChain: onChain });
  }
  return out;
}
const allRefused = (rs: Awaited<ReturnType<typeof refused>>) => rs.every((r) => r.sdk !== "DECRYPTED" && r.relayer.outcome === "refused" && !r.allowedOnChain);

const steps: Record<string, () => Promise<void>> = {
  /** Gas of 100 payments in one transaction, the most that work, and the first number that fails. */
  async limits() {
    const N = 126;
    const maker = JSON.parse(readFileSync("reports/p1-permissions.json", "utf8")).setup.maker.address as Address;
    const m = live.artifact("HandleMaker").abi;
    const amounts: Hex[] = [];
    for (let i = 0; i < N; i += 63) {
      const r = await live.send("TREASURY", maker, encodeFunctionData({ abi: m, functionName: "make", args: [Array.from({ length: 63 }, (_, k) => BigInt(1_000 + i + k)), at("TREASURY")] }));
      amounts.push(...(parseEventLogs({ abi: m, logs: r.logs, eventName: "Made" })[0] as unknown as { args: { amounts: Hex[] } }).args.amounts);
    }
    const allow = [];
    for (const part of [amounts.slice(0, 100), amounts.slice(100)]) {
      const r = await live.aclCalls("TREASURY", part.map((h) => ({ functionName: "allow" as const, args: [h, sd()] })));
      allow.push({ amounts: part.length, tx: r.transactionHash, gas: r.gasUsed });
    }
    let lo = 2;
    let hi = N + 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((await refusal("TREASURY", "disclose", discloseArgs(at("REVIEWER2"), amounts.slice(0, mid)))) === "ACCEPTED") lo = mid;
      else hi = mid;
    }
    const go = (auditor: Address, n: number, gas?: bigint) => live.send("TREASURY", sd(), encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "disclose", args: discloseArgs(auditor, amounts.slice(0, n)) }), 0n, gas);
    const why = hi <= N ? await refusal("TREASURY", "disclose", discloseArgs(at("REVIEWER2"), amounts.slice(0, hi))) : "none";
    // Every size gets its own auditor, because an amount can be used once per auditor.
    const hundred = await go(at("REVIEWER"), 100);
    const tooMany = hi <= N ? await go(at("REVIEWER2"), hi, 15_000_000n) : null;
    const most = await go(at("REVIEWER2"), lo);
    save("limits", { allow, discloseOf100: { tx: hundred.transactionHash, gas: hundred.gasUsed }, most: { amounts: lo, tx: most.transactionHash, gas: most.gasUsed }, firstFailure: tooMany && { amounts: hi, tx: tooMany.transactionHash, status: tooMany.status, reason: why } });
  },

  /** Two transactions for the holder: the grants, then `disclose`. Who can read what, through the SDK and the relayer. */
  async oneTransaction() {
    const { from, to, expected } = period;
    const made = await create({ as: "BOOKS", auditor: at("REVIEWER3"), token: TOKEN, direction: "in", from, to, label: "Q4 2026 incoming" }, sources());
    await live.settled(() => live.allowed(made.total, at("REVIEWER3")), true);
    const auditor = await live.captured("REVIEWER3", made.total, sd(), { contracts: [sd(), TOKEN] });
    const control = await auditor.swap(made.total, sd()); // the same request shape works for the total
    const [holder, outsider] = await Promise.all([live.decrypt("BOOKS", made.total, sd()), live.decrypt("OUTSIDER", made.total, sd())]);
    const targets = payments.flatMap((p, i) => [{ what: `payment ${i + 1}, through the token`, handle: p.handle, contract: TOKEN }, { what: `payment ${i + 1}, through the disclosure`, handle: p.handle, contract: sd() }]);
    const refusals = await refused("REVIEWER3", auditor.swap, targets);
    const pass = made.transactions === 2 && auditor.result.ok && String(auditor.result.value) === String(expected) && control.outcome === "decrypted" && holder.ok && !outsider.ok && allRefused(refusals);
    save("oneTransaction", { ...made, expected, auditorReads: auditor.result, relayerControl: control, holderReads: holder, outsider, refusals, pass });
  },

  /** Open, add two payments, cancel. Nobody can read the running total, nothing can go on, and the payments are free. */
  async cancel() {
    const { from, to, expected } = period;
    const amounts = payments.map((p) => p.handle);
    const r0 = await live.send("BOOKS", sd(), openCall(sd(), { ...scope, auditor: at("REVIEWER4") }).data);
    const id = parseEventLogs({ abi: DISCLOSURE_ABI, logs: r0.logs, eventName: "Opened" })[0]!.args.id;
    const added = await live.send("BOOKS", sd(), addCall(sd(), id, amounts.slice(0, 2)).data);
    const running = (await live.pub().readContract({ address: sd(), abi: DISCLOSURE_ABI, functionName: "disclosures", args: [id], blockNumber: added.blockNumber }))[6];
    await live.settled(async () => (await refusal("BOOKS", "disclose", discloseArgs(at("REVIEWER4"), amounts))) === "AmountUsedBefore", true);
    const cancelled = await cancel(String(id), "BOOKS");
    await live.settled(async () => (await live.pub().readContract({ address: sd(), abi: DISCLOSURE_ABI, functionName: "disclosures", args: [id] }))[3], true);
    const after = [];
    for (const [what, name, args] of [["add after cancel", "add", [id, amounts.slice(2, 3)]], ["close after cancel", "close", [id]], ["cancel twice", "cancel", [id]]] as const) {
      const reason = await refusal("BOOKS", name, args);
      const r = await live.send("BOOKS", sd(), encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: name, args } as never), 0n, 1_500_000n);
      after.push({ attack: what, tx: r.transactionHash, status: r.status, reason });
    }
    // The holder's own payment gives a working request; the running total is then asked for with it.
    const holder = await live.captured("BOOKS", amounts[0]!, TOKEN, { contracts: [TOKEN, sd()] });
    const made = await create({ as: "BOOKS", auditor: at("REVIEWER4"), token: TOKEN, direction: "in", from, to, label: "after a cancel" }, sources());
    await live.settled(() => live.allowed(made.total, at("REVIEWER4")), true);
    const auditor = await live.captured("REVIEWER4", made.total, sd(), { contracts: [sd(), TOKEN] });
    const target = [{ what: "running total of the cancelled disclosure", handle: running, contract: sd() }];
    const refusals = [...(await refused("REVIEWER4", auditor.swap, [...target, { what: "payment 1", handle: amounts[0]!, contract: TOKEN }])), ...(await refused("BOOKS", holder.swap, target))];
    const reopened = await refusal("BOOKS", "close", [id]);
    const pass = after.every((x) => x.status === "reverted" && x.reason === "AlreadyCancelled") && reopened === "AlreadyCancelled" && holder.result.ok && auditor.result.ok && String(auditor.result.value) === String(expected) && allRefused(refusals);
    save("cancel", { id: String(id), openTx: r0.transactionHash, addTx: added.transactionHash, cancelTx: cancelled.tx, cancelGas: cancelled.gas, running, after, disclosedAgain: { id: made.id, tx: made.discloseTx?.tx, transactions: made.transactions, auditorReads: auditor.result }, refusals, pass });
  },

  /** The attempts that would give a payment away, through `add` and through `disclose`. All must revert on chain. */
  async refuse() {
    const d = need("oneTransaction") as { total: Hex; id: string };
    const allow = await live.aclCalls("BOOKS", [d.total, fresh].map((h) => ({ functionName: "allow" as const, args: [h, sd()] })));
    await live.settled(() => live.allowed(fresh, sd()), true);
    const out = [];
    const cases = [
      ["an old total plus one new payment, for the same auditor", at("REVIEWER3"), [d.total, fresh], "AmountIsATotal"],
      ["an old total plus one new payment, for another auditor", at("REVIEWER"), [d.total, fresh], "AmountIsATotal"],
      ["a payment that is already in a total for this auditor", at("REVIEWER3"), [payments[0]!.handle, fresh], "AmountUsedBefore"],
      ["the same payment twice", at("REVIEWER"), [fresh, fresh], "AmountRepeated"],
      ["one payment alone", at("REVIEWER"), [fresh], "TooFewAmounts"],
    ] as const;
    for (const [attack, auditor, amounts, want] of cases) {
      const args = discloseArgs(auditor, [...amounts]);
      const reason = await refusal("BOOKS", "disclose", args);
      const r = await live.send("BOOKS", sd(), encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "disclose", args }), 0n, 2_500_000n);
      out.push({ route: "disclose", attack, tx: r.transactionHash, status: r.status, reason, want });
      if (want === "TooFewAmounts") continue; // step by step, that one is refused by close
      const id = await open("BOOKS", auditor, "must be refused");
      await live.settled(async () => (await live.pub().readContract({ address: sd(), abi: DISCLOSURE_ABI, functionName: "disclosures", args: [id] }))[0] === at("BOOKS"), true);
      const reason2 = await refusal("BOOKS", "add", [id, amounts]);
      const r2 = await live.send("BOOKS", sd(), add(id, [...amounts]), 0n, 2_500_000n);
      out.push({ route: "add", attack, tx: r2.transactionHash, status: r2.status, reason: reason2, want });
    }
    save("refuse", { allowTx: allow.transactionHash, attempts: out, pass: out.every((x) => x.status === "reverted" && x.reason === x.want) });
  },

  /** `disclosure check` on the new disclosures, and on the two of GATE 3 at the earlier contract. */
  async check() {
    const [one, again] = [need("oneTransaction") as { id: string; closedInBlock: number }, need("cancel") as { id: string; disclosedAgain: { id: string } }];
    const h = await history(sources());
    const v1 = deployments().ScopedDisclosureV1!.address;
    const out: Record<string, unknown> = {};
    for (const [name, id, contract, want] of [["one transaction", one.id, undefined, "COMPLETE"], ["cancelled", again.id, undefined, "CANCELLED"], ["after the cancel", again.disclosedAgain.id, undefined, "COMPLETE"], ["GATE 3, complete", "3", v1, "COMPLETE"], ["GATE 3, one left out", "5", v1, "NOT COMPLETE"]] as const) {
      const r = await check(id, sources(), h, contract);
      out[name] = { contract: r.disclosure.contract, id, result: r.result, ok: r.result === want, conclusion: r.conclusion, warnings: r.warnings };
    }
    save("check", { ...out, pass: Object.values(out).every((x) => (x as { ok: boolean }).ok) });
  },
};

const step = process.argv[2] ?? "";
if (!steps[step]) throw new Error(`usage: disclosure-live.ts ${Object.keys(steps).join(" | ")}`);
try {
  await steps[step]!();
} catch (e) {
  console.error(redact(`${step} failed: ${errorMessage(e)}`));
  process.exitCode = 2;
}
process.exit();
