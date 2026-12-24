# The second audit, 23 and 24 December 2026

Nine agents that had not written the code looked at one part each: contracts, scanner, page, payments and totals, command line, data job, tests, secrets, and claims. Each worked in its own copy and proved a finding with a test that fails, where that was possible. We then read each finding in the code before we changed anything.

**No contract had to change. No key and no private address of a provider was found in the files, the page or the full history. No permission in the saved history was hidden:** the reports of all 2,458 holders are the same before and after the scanner's corrections.

## What was wrong and is corrected

| Part | Finding | Severity | Test |
|---|---|---|---|
| Page | The holder corrects the auditor's address while the wallet reads the amounts, and the total still goes to the old one | high | `web/test/sending.web.ts`, B2 |
| Page | The result of a check for an older form is shown for the new one | high | `web/test/sending.web.ts`, B1 |
| Totals | A green COMPLETE for a total that also holds tokens which the holder made for itself | high | `cli/test/totals.test.ts` |
| Totals | One provider that lies could make a total with a missing payment look COMPLETE | high | `cli/test/totals.test.ts`, `cli/test/totals-cli.test.ts` |
| Command line | `seed make recording`, as the README describes it, worked only with the author's wallets | high | `cli/test/seed-clone.test.ts` |
| Scanner | A contract could take an account off the review list by calling a balance a payment or a limit | high | `cli/test/hidden-reader.test.ts` |
| Scanner | One strange contract, or one silent provider, stopped `verify` without a verdict | medium | `cli/test/strange.test.ts` |
| Page | "Nothing was sent" was said after any error of the wallet, also if it had sent | medium | `web/test/sending.web.ts`, B5 |
| Page | A fix was refused on a page that had been open for more than about 75 minutes | medium | `web/test/sending.web.ts`, B8 |
| Page | A tab that was open for two days never got the newer saved history | medium | `web/test/truth.web.ts`, B15 |
| Page | A total could be sent from a preview although the newest events were missing | medium | `web/test/safety.web.ts`, B22 |
| Totals | The second confirmation is rejected, and the page said "Nothing was sent", although the first one gave access for good | medium | `web/test/verdict.web.ts` |
| Totals | A sum above 2^64 was not noticed | medium | `cli/test/totals.test.ts` |
| Totals | A payer who gives the same auditor a total can make a single payment visible. Now there is a warning | medium | `cli/test/totals.test.ts` |
| Command line | A mistyped address was accepted; for `disclosure create`, a permanent permission was given before it stopped | medium | `cli/test/typo.test.ts` |
| Command line | An endpoint under two names could confirm itself | medium | `cli/test/commands.test.ts` |
| Command line | After a fix, a provider's error hid that the fix was sent and confirmed | medium | `cli/test/apply.test.ts` |
| Secrets | A key that a provider repeats alone in its error was printed | medium | `cli/test/redact.test.ts` |
| Data job | A short first range made every later question short, and used up OnFinality's questions of the day | medium | `cli/test/job-log.test.ts` |
| Claims | 16 sentences were wrong or out of date, for example "every hour" | medium | `docs/submission/CLAIMS.md` |

About 45 smaller points are corrected as well: wrong sentences in rare states, exit codes, the licence text of comlink, contracts that became wallets again in the published data, and rules without a test. ADR-026 names the decisions.

**A second look.** A tenth agent looked for mistakes that these corrections made. It found no way to send something else than what is on screen, to send twice, or to get a COMPLETE without proof. It found five smaller mistakes, and all five are corrected. The two that people would have met: a preview ended although no new event was read, and after a finished total the check of another direction or token showed nothing (`web/test/sending.web.ts`). Running the commands with the real providers showed one more: `disclosure check` asked the provider with the shortest range first and waited more than 8 minutes. It now takes 14 seconds. On the auditor's page, the same new question held the verdict back for up to 22 seconds when two providers had no free requests left. The page now shows the verdict first and says what it is still asking: 6.3 seconds in the same situation.

**The tests themselves.** One agent made 409 small errors in the code, one at a time, and ran the quick tests of the changed file: 281 were noticed, 5 timed out, 3 were in a file that no test uses, up to 119 were not noticed. Its new tests (`cli/test/gap-*.test.ts`) notice 40 of these. It found no error in the product. The rest is not sorted: some may be noticed by the 9 slow test files, which it did not run.

## What stays open, on purpose

- **Rules without a test:** `cli/commands/confirm.ts`, and part of the guards in `cli/commands/fix.ts`. Up to 79 of the small errors above.
- **A value in a rare number type counts as a balance** (16 values in the history).
- **A stranger can block a total for a period** with two empty payments. The threat model names the way out.
- **If the two addresses in `.env` are swapped,** the files in `.cache` still belong to the old order. Delete `.cache` then.
- **A download that times out is repeated and not made smaller.** Not seen with a real provider.
- **After about 2.5 days without a finished run of the data job,** a run may no longer fit into its 2 hours. This is an estimate from the ledger, not a test. `tape update` and a push repair it.
- **Ctrl+C during `site data`** leaves a folder in the temporary directory.
- **`docs/research/DECISION.MD`** is public and names other entrants. Samyaak decides about it.

## Not proven

- That a real provider ever repeated a key, lost an event for good, or lied. The tests use invented providers.
- Why GitHub starts few of the planned runs. Nothing in the workflow explains it.
- Real wallets: only MetaMask, by one person, and not all steps (`docs/MANUAL_TEST.md`).

