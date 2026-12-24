# Every claim and its source

For `DEMO.md`, `X_THREAD.md` and `HACKQUEST.md`. A claim without a source here does not go out. Checked on 23 Dec 2026.

| # | Claim | Used in | Source |
|---|---|---|---|
| 1 | Confidential tokens (ERC-7984) hide amounts, not who may read them | all | `docs/SPEC.md`, "Exposure types"; the events are public: `docs/VERIFICATION_LEDGER.md` |
| 2 | It lists who can read and who can move | all | `docs/SPEC.md`, "Product"; `reports/scan-showcase.json` |
| 3 | Every problem in the demo treasury was planted by us | all | `reports/seed-showcase.json` (`"note": "seeded demo"`), ADR-007 |
| 4 | Two accounts can move the demo treasury's tokens: one has a limit, one never expires | video, post 3 | `reports/seed-showcase.json`, first two entries |
| 5 | Others can read new payments, and others keep past amounts for good | video, post 3 | `reports/seed-showcase.json`; `docs/submission/images/demo-overview.png` |
| 6 | "4 permissions you can end now", "all 11 findings" | video | `docs/submission/images/demo-overview.png`, `reports/p7-rehearsal.json` |
| 7 | Nobody can undo a permanent grant | all | `docs/reports/GATE1.md`, test (f); `docs/THREAT_MODEL.md`, "What Heimdall cannot protect", 1 and 2 |
| 8 | A delegate reads a payment; the holder ends it with one transaction; another payment is refused by the SDK and by Zama's relayer | all | `reports/p7-rehearsal.json` (RECORDING_8), `reports/p6-live.json` (RECORDING_6 on this computer, RECORDING_8 on the public site, Chrome and Firefox each). End of access: `0xec8a7d3e61b3674a242029b6960c485e20eb79849f32e9d77f32eb0d9220843c` |
| 9 | It counts as ended only when a provider that did not supply the history says so | video, form | ADR-015, ADR-022; `web/test/fix.web.ts` |
| 10 | About 5 seconds from the click to the confirmation | form | `reports/p6-live.json`: `clickToConfirmed` 4.264 (Chrome) and 5.446 (Firefox) on the public site, 5.04 and 4.875 on this computer |
| 11 | The contract adds the amounts while they stay encrypted | video, post 5, form | `src/ScopedDisclosure.sol` (`FHE.add`); `test/ScopedDisclosure.t.sol` |
| 12 | The auditor reads the total of 9 payments, equal to their sum, and is refused on a single one | form (video and post without the number) | `reports/p6-live.json`, "public site": `rightTotal`, "the auditor is refused on a single payment" |
| 13 | The page confirms that the total holds every payment of the period that the auditor cannot read directly | video | ADR-018; `reports/p7-rehearsal.json`: "COMPLETE: the total holds all 7 payments received … that the auditor cannot read directly, and nothing else" |
| 14 | The page checks the amounts first, after a signature, and Heimdall says what a total could give away | video, post 5 | `web/app/screens/disclose.tsx`; `docs/submission/images/total-preview.png` |
| 15 | 1,573 testnet wallets, 240 (15.3%), excluding likely payers | post 2, form | `reports/stats.json`, field `conclusion`; `docs/reports/GATE6.md`, "Statistics" |
| 16 | Compared with the chain for 8 addresses, 3 of them our own demos, 0 mismatches, accounts without access included | video, post 6, form | `reports/verify-*.json`: 8 files, each `"verdict": "PASS"`, `mismatchCount` 0, `neverGranted` above 0 |
| 17 | Rebuilt from every event of Zama's access list | post 6, form | ADR-005; a second provider returned the same 207,525 events (207,945 in one of the 8 runs): `reports/verify-*.json`, `eventList` |
| 18 | No wallet is needed to look; the command line needs no key to scan | post 8, form | README, "Quick start"; run in a clean clone: `docs/reports/GATE6.md` |
| 19 | No outside audit; testnet only | all | `docs/THREAT_MODEL.md`; chain guard in `cli/lib/live.ts` (`requireTestnet`) |
| 20 | It does not hide addresses, times or the number of payments | video, post 7, form | `docs/THREAT_MODEL.md`, "What Heimdall cannot protect", 3 |
| 21 | Contract addresses, source verified on Sourcify | form | `cli/lib/chains.ts`, `data/deployments.json`; ledger, "The source of ScopedDisclosure version 2" |
| 22 | The contract refuses fewer than 2 amounts, one used before for the same auditor, and one the auditor can read | form | `src/ScopedDisclosure.sol`; `test/ScopedDisclosure.t.sol` |
| 23 | Money paid on can be in two totals; the page says so, and cannot detect it | form | ADR-019, point 5; `web/test/pay.web.ts` |
| 24 | Who can decrypt what (the table) | form | `web/app/screens/data.tsx` (`ROWS`); `docs/SPEC.md`, "Exposure types" and "What it cannot do"; `docs/THREAT_MODEL.md`, points 1, 3 and 6 |
| 25 | Amounts are decrypted only in the open tab and never stored | form | `web/app/read.ts` (`NoAmounts`); `reports/p6-live.json`: `amountKept` false, `amountInConsole` false |
| 26 | Not up to date: the page says so and switches the fixes off | form | `web/test/load.web.ts`, "every event provider down" |
| 27 | Addresses above about 15,000 events are too large for the page | form | ADR-011; `cli/core/site.ts`, `MAX_EVENTS`; `docs/THREAT_MODEL.md`, point 9 |
| 28 | Layout checked at phone width and in dark mode; a permission ended with the keyboard alone | form | `web/test/shots.web.ts`, `web/test/quality.web.ts` |
| 29 | AI agents looked for problems during the work | form | `docs/THREAT_MODEL.md`, first paragraph; `docs/reports/GATE6.md` |
| 30 | Zama's SDK 3.10.0; reused work | form | `package.json`; README, "Reused work"; first lines of `cli/lib/*.ts` |
| 31 | Waiting times, pop-ups and account changes of the video | video | `reports/p7-rehearsal.json` |
| 32 | We found no wallet or explorer that shows the full list | form | `docs/research/DECISION.MD`, "verified as far as the searches reached". It is about what we found, not a proof |
| 33 | One person, with an AI coding assistant | form | the commit messages |
| 34 | One contract is behind 44 of the 240 wallets, nobody else behind more than 10 | form | `reports/stats-readers.json`, made by `cli/spikes/stats-readers.ts` |
| 35 | A bookkeeper who can read every new payment in one token | post 3 | `reports/seed-showcase.json`, "delegate for cUSDCMock"; `docs/submission/images/permission.png` |
| 36 | Who sees a lookup; the key servers can decrypt together | form | `docs/THREAT_MODEL.md`, "What the page tells others" and "Who has to be trusted" |
| 37 | Wrapped and unwrapped amounts are public | form | `ERC7984ERC20Wrapper.sol` of OpenZeppelin 0.5.3: `wrap` takes a plain amount, `_unwrap` calls `makePubliclyDecryptable` (lines 82, 218) |
| 38 | The page also refuses a total with fewer than 2 payments above 0 | form | `web/test/pay.web.ts`; `reports/p6-live.json`, "a total of one real and one empty payment is refused" |
| 39 | What mainnet would need | form | `docs/THREAT_MODEL.md`, last list |
| 40 | What worked with real MetaMask, and what is not confirmed | form | `docs/MANUAL_TEST.md`, "Result, 23 Dec 2026" |

## Left out on purpose

- **960,975 pairs:** 835,486 of them come from one address (`reports/verify-0x143be82d.json`). "8 addresses, 0 mismatches" is the honest form.
- **"Updated every hour":** 4 of the planned runs had started up to 24 Dec 2026, 00:26 UTC, and planned are two an hour. The first failed, the last three worked.
- **"MetaMask works" without a limit:** one person tried it on one treasury, and steps 7 and 9 are not reported.
- **Any comparison with Zama's SDK about wildcard delegations:** the SDK checks them for a known pair.
