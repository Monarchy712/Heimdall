/**
 * P3-C2, live on chain 97: can the planted readers of SHOWCASE really read, and only what they should?
 * It never touches a RECORDING treasury, whose payments must stay undecrypted. Evidence: reports/p3-seed-readers.json.
 *   npx tsx cli/spikes/seed-live.ts
 */
import type { Address } from "viem";
import { readSeed } from "../commands/seed.js";
import { CHAIN } from "../lib/chains.js";
import { deployments } from "../lib/deployments.js";
import { loadDotEnv } from "../lib/env.js";
import { writeJson } from "../lib/files.js";
import * as live from "../lib/live.js";
import type { Hex } from "../lib/rpc.js";

loadDotEnv();
const t = readSeed().SHOWCASE!;
const usdc = CHAIN.cUSDCMock as Address;
const eur = deployments().DemoToken!.address as Address;
const gbp = deployments().DemoLimitToken!.address as Address;
type P = { handle: Hex; amount: string };
const [p1, p2, p3] = t.steps.payments as [P, P, P];
const [seen] = t.steps["demoEUR payments, observed"] as [P];
const [unseen] = t.steps["demoEUR payment, not observed"] as [P];
const [pound] = t.steps["demoGBP payment"] as [P];
const T = t.address;

const cases: [who: string, what: string, p: P, contract: Address, delegator: Address | undefined, can: boolean][] = [
  ["SEED_BOOKKEEPER", "a cUSDCMock payment, as delegate for one contract", p3, usdc, T, true],
  ["SEED_BOOKKEEPER", "a demoGBP payment, outside its contract", pound, gbp, T, false],
  ["SEED_ADVISER", "a cUSDCMock payment, as wildcard delegate", p3, usdc, T, true],
  ["SEED_ADVISER", "a demoGBP payment, as wildcard delegate", pound, gbp, T, true],
  ["SEED_FORMER", "a cUSDCMock payment, after its delegation ended", p3, usdc, T, false],
  // The delegator is the token. The network refuses a request that names the token as the contract too, but a wildcard
  // delegation covers every address with access to the amount, so the reader names the holder instead.
  ["SEED_SUPPORT", "a demoEUR payment, as the token's reader", seen, T, eur, true],
  ["SEED_SUPPORT", "a demoEUR payment, naming the token twice", seen, eur, eur, false],
  ["SEED_SUPPORT", "a cUSDCMock payment, a token it has nothing to do with", p3, T, eur, false],
  ["SEED_OBSERVER", "a demoEUR payment from before it was removed", seen, eur, undefined, true],
  ["SEED_OBSERVER", "a demoEUR payment from after it was removed", unseen, eur, undefined, false],
  ["SEED_AUDITOR", "the payment it was given", p1, usdc, undefined, true],
  ["SEED_AUDITOR", "another payment", p3, usdc, undefined, false],
  ["SEED_COLLEAGUE", "the payment the auditor passed on", p1, usdc, undefined, true],
  ["SEED_LIMITED", "a demoGBP payment, as an operator that never moved anything", pound, gbp, undefined, false],
];
const out = [];
for (let i = 0; i < cases.length; i += 5)
  out.push(
    ...(await Promise.all(
      cases.slice(i, i + 5).map(async ([who, what, p, contract, delegator, can]) => {
        const r = await live.decrypt(who, p.handle, contract, delegator);
        const right = can ? r.ok && String(r.value) === p.amount : !r.ok && /NotEntitled|Delegation|not.*(allowed|delegated|entitled)|cannot be equal to contractAddress/i.test(r.error);
        return { who, account: live.addressOf(who), what, handle: p.handle, expected: can ? p.amount : "refused", got: r.ok ? String(r.value) : r.error, right };
      }),
    )),
  );
const pass = out.every((x) => x.right);
writeJson("reports/p3-seed-readers.json", { chainId: CHAIN.id, treasury: T, note: "seeded demo", publicAmount: p2.handle, results: out, pass });
for (const x of out) console.log(x.right ? "ok  " : "BAD ", x.who, "|", x.what, "| expected", x.expected, "| got", x.got.slice(0, 160));
console.log("pass", pass);
process.exit(pass ? 0 : 2);
