# Tasks

Format: `- [ ] ID task (evidence)`. Phases and gates are in `docs/PLAN.md`.

## P0 Setup, 22 Dec
- [x] P0-T1 Toolchain: `npm run lint` exits 0; `forge test` gives `3 tests passed, 0 failed, 0 skipped`
- [x] P0-T2 Fetcher, range ledger, hashing and logging adapted from Janus: `cli/test/logs.test.ts`
- [x] P0-T3 Decoders for the ACL and both token layouts: `cli/test/abi.test.ts`
- [x] P0-T4 Fact ledger: `heimdall facts` exits 0, 1,657 real ACL logs decoded
- [x] P0-T5 Docs

`npm test`: `Test Files 4 passed (4)`, `Tests 21 passed (21)`.

## P1 Live spikes
- [x] P1-T1 RPC probe and history guard: `heimdall rpc probe` exits 0, 5 of 5 runs. The RPC has bad spells (ledger, "RPC findings")
- [x] P1-T2 Decoded all 166,923 ACL events since deployment, none unknown. cUSDCMock uses the older layout
- [x] P1-T3 Full scan: 1,016 calls, 151 s. Filtered scan on `0x45f1445c…ed7d`: missed 19 of 663 grants, so it is dropped (ADR-005)
- [x] P1-T4 Wallets generated and funded
- [x] P1-T5 (a), (b), (c) pass live, no fallback needed: `docs/reports/GATE1.md`
- [x] P1-T6 (d) limits confirmed live: 31 sequential, 60 native, 124 balanced tree. Safe batch: 100
- [x] P1-T7 (e) access ends at the revoke's block; (f) `allow()` is permanent, for an auditor and for an ex-observer

`forge test`: `12 tests passed, 0 failed`. **GATE 1: GO.**

## P2 Reducer, map, verify
- [x] P2-T1 Tape: 184,378 events up to block 149,947,527, 5.1 MB, sha256 `be24977e…`; `cli/test/tape.test.ts`; same hash in one step or in updates
- [x] P2-T2 Reducer: 0 problems on the real tape; `cli/test/reducer.test.ts`
- [x] P2-T3 Exposure map: `cli/test/exposure.test.ts`; all 19 self-grants shown
- [x] P2-T4 Classification (ADR-009): fake-token fixture in `cli/test/exposure.test.ts`
- [x] P2-T5 `verify`: test holder PASS, 1,163,814 pairs at 12 blocks, 0 mismatches, every handle against every ACL account (`reports/verify-0x45f1445c.json`)
- [x] P2-T6 Second RPC and receipts: 169,380 of 169,380 ACL events equal; 137 receipts and 20 whole blocks equal
- [x] P2-T7 Tamper tests: `cli/test/tamper.test.ts` (150 real events, 4 changes) and live, `reports/tamper-*.json`: 4 of 4 FAIL and name the event
- [x] P2-T8 CLI `scan` and `verify` on 5 real holders: 5 of 5 PASS, 0 mismatches (`reports/scan-*.json`, `reports/verify-*.json`)
- [x] P2-T9 Fresh clone, no `.env`, no RPC: 5 of 5 scan reports are byte-identical, `npm test` 69 passed and 1 skipped (it needs Foundry's build output)

`npm test`: `Test Files 13 passed (13)`, `Tests 70 passed (70)`. `forge test`: `13 tests passed, 0 failed`. **GATE 2: GO**, `docs/reports/GATE2.md`.

## P3 Corrections, ScopedDisclosure, demo treasury
- [x] P3-A1 A token is EXPECTED only on its own values: `cli/test/exposure.test.ts` (A1), failed before the fix. 49 of 1,380 real wallets change, 5 of them looked clean before
- [x] P3-A2 At least one checkpoint and all sampled blocks from the independent provider; ADR-012: `cli/test/verdict.test.ts` (A2), `cli/test/sources.test.ts`
- [x] P3-A3 Headline separates transfers and balances, current balance, app values: `cli/test/exposure.test.ts` (A3)
- [x] P3-A4 Full verdict offline for every event type: `cli/test/verdict.test.ts` (A4), 7 kinds of event, 4 changes each; one limit documented in ADR-012
- [x] P3-A5 Distinct pairs apart from repeats: `cli/test/verdict.test.ts` (A5)
- [x] P3-A6 `heimdall stats`: `cli/test/stats.test.ts`, `reports/stats.json` (1,380 wallets, ours left out through `data/labels.json`)
- [x] P3-A7 LICENSE, rerun at the old block (5 of 5 PASS, 0 mismatches), corrections in GATE2.md
- [x] P3-B1 open, add, close (`src/ScopedDisclosure.sol`)
- [x] P3-B2 every refusal rule, one test each; removing any rule makes a test fail (18 of 18)
- [x] P3-B3 no way to re-share: every `Allowed` event listed, no delegatecall in the bytecode
- [x] P3-B4 fuzz over random splits, reused total for the same and another auditor, overflow
- [x] P3-B5 limits: 123 amounts per transaction, locally and live; batch size stays 100 (6,396,554 gas live)
- [x] P3-B6 `disclosure create` and `disclosure check`
- [x] P3-B7 live run: total 6,615.75 equals the sum, 11 of 11 other requests refused by SDK and relayer, 3 reuse attempts reverted (`reports/p3-disclosure.json`)
- [x] P3-B8 limits documented in SPEC.md
- [x] P3-C1 `seed make showcase` and `seed make recording`: SHOWCASE and two RECORDING treasuries on chain 97, `data/seed.json` (ADR-013)
- [x] P3-C2 11 planted exposures each, operator limit live with OpenZeppelin `bc5919b` (built on the first attempt); `test/demo/Demo.t.sol`; readers tested live, 14 of 14 (`reports/p3-seed-readers.json`)
- [x] P3-C3 6 payments in each RECORDING treasury that no Heimdall wallet has decrypted. `data/seed.json` lists them with their plain amounts
- [x] P3-C4 `data/labels.json`, "seeded demo"; `scan` prints it, `stats` leaves them out
- [x] P3-C5 tape to block 149,964,007; `seed check` 11 of 11, 0 unexplained, on all three; `verify` PASS on SHOWCASE and RECORDING_1, 12 of 12 independent; 4 of 4 live tamper runs FAIL and name the event

`npm test`: `Test Files 17 passed (17)`, `Tests 126 passed (126)`. `forge test`: `47 tests passed, 0 failed, 0 skipped`. **GATE 3: GO**, `docs/reports/GATE3.md`.

## P4 Corrections, disclosure version 2, fix flows, web risk test
- [x] P4-A1 "Probably your payer" as its own reason, still REVIEW: `cli/test/exposure.test.ts`, the real example in `cli/test/real.test.ts`. 334 of 1,414 real wallets change; no review count changes
- [x] P4-A2 `stats` with concentration: `cli/test/stats.test.ts`, `reports/stats.json`. 334 of 532 confirmed; 305 of the 532 have only probable payers, 227 (16.1%) remain
- [x] P4-A3 Shared values in the summary: `cli/test/exposure.test.ts`, `cli/test/real.test.ts`. 311 real wallets get the line, 82 of them had been told "only you"
- [x] P4-A4 Ex-delegate warning by payment time, expiry included; `disclosure create` refuses unless `--allow-known-payments`: `cli/test/disclosure.test.ts` (P4-A4)
- [x] P4-B1 `cancel`: 6 `test_cancel_*` tests, `testFuzz_anyOrderOfCalls` (96 random orders against a model); live 28,225 gas
- [x] P4-B2 `disclose` in one transaction, by the same code as the three steps; the holder confirms 2 transactions
- [x] P4-B3 25 rules on both routes (`StepByStepTest`, `OneTransactionTest`), `Allowed` list and fuzz included; removing any of 28 rules makes a test fail; largest batch 123 locally and live, 100 amounts cost 6,558,918 gas
- [x] P4-B4 Version 2 at `0x1aa5af7cf5b5f083d06fee35f062571f86f26b88`; `disclosure check --contract` for version 1; `reports/p4-disclosure.json`: 10 of 10 single payments refused, 9 of 9 attacks reverted
- [x] P4-C1 Pure fix module: `cli/core/fix.ts`, `cli/core/calls.ts`; `cli/test/pure.test.ts` walks their imports and finds no Node module, network or key
- [x] P4-C2 `fix plan`: `cli/test/fix.test.ts`, one test per exposure type, calldata compared with the compiled tokens of both layouts
- [x] P4-C3 What the account can still do: `cli/test/fix.test.ts` (C3); live in `reports/p4-fix.json` (`both`): after the one-contract delegation ended, the wildcard still read a payment, and the report had said so
- [x] P4-C4 Guards: 10 tests in `cli/test/fix.test.ts` (C4), plus `refuseShowcase` in `cli/test/confirm.test.ts`
- [x] P4-C5 `fix apply`: `cli/test/confirm.test.ts`; the provider that built the tape is never asked
- [x] P4-C6 Live revokes on RECORDING_1: 2 delegates refused by SDK and relayer on payments nobody had decrypted, 2 operators refused with `ERC7984UnauthorizedSpender`; `reports/p4-fix.json`
- [x] P4-C7 Broad access replaced: disclosure 10 is COMPLETE without a warning; both periods that touch old payments are refused, nothing sent; `reports/p4-fix.json` (`replace`)
- [x] P4-C8 Scan and verify afterwards: 10 accounts to review became 6, exactly 4 permissions gone; `verify` PASS, 13 of 13 checkpoints independent
- [x] P4-D1 Static page in headless Chrome under `/heimdall/`, no special headers: `cli/spikes/web-risk.ts`, `reports/p4-web.json`
- [x] P4-D2 Decrypt, revoke, refusal in the browser: tx `0x61d52ce267aab431f46a7da5abcd9de8612c1f54a79ea617eec7c37001535933`; `cli/test/build-check.test.ts` searches builds for keys and RPC URLs
- [x] P4-D3 Cross-origin isolation not needed; page ready in 0.2 s, 250 KB, 494 KB with the first decryption
- [x] P4-D4 PublicNode for events: 1 hour in 1.6 s, 24 hours in 3.5 s, both equal to our own RPC
- [x] P4-D5 Scan in the browser equals the CLI (same hash); all 2,013 wallet files give the same map as the whole history
- [x] P4-D6 ADR-011 accepted with measurements

`npm test`: `Test Files 23 passed (23)`, `Tests 220 passed (220)`. `forge test`: `91 tests passed, 0 failed, 0 skipped`. **GATE 4: GO**, `docs/reports/GATE4.md`.

## P5 Web app
- [x] P5-A1 Permissions given before the first payment: shown, endable, counted apart: `cli/test/exposure.test.ts`, `cli/test/fix.test.ts`, `cli/test/verdict.test.ts` (P5-A1). 55 of 2,011 real wallets see a hidden operator, 37 of them one that can move tokens today
- [x] P5-A2 Snapshot gap: a value that may be older than the snapshot is named: `cli/test/fresh.test.ts`, `cli/spikes/delta.ts`. 290 wallets over 24 hours: 0 wrong counts, 1 wallet had 2 older values and is now warned
- [x] P5-B1 Data job: extend, cut, build, publish: `cli/test/site.test.ts`; run for real twice, from the repository and from its own published copy (ADR-011)
- [x] P5-B2 The job refuses wrong hashes, a different second list, and missing events: `cli/test/site.test.ts`: each new event left out, added or changed by any provider, changed files, removed events; tried for real with a tampered copy
- [x] P5-B3 Keyless RPCs only: no key and no secret in `.github/workflows/site.yml`
- [x] P5-B4 Relative paths: `web/vite.app.config.ts` (`base: "./"`); tested under `/Heimdall/`. The job takes the address of the site from GitHub
- [x] P5-B5 Secret check over the full git history: `cli/spikes/history-secrets.ts`: 502 objects, 39 commits, 124,276 possible keys, 25 secrets looked for. No secret. 3 false alarms were npm file names, now excepted (`cli/test/build-check.test.ts`)
- [x] P5-B6 Minimal page on local main, PUSH NOW: sent on 22 Dec 2026. Not pushed yet, so the public site and the scheduled run are NOT YET PROVEN
- [x] P5-C1 Loader and its six hard cases: `cli/test/load.test.ts`
- [x] P5-C2 Start: `web/app/screens/start.tsx`, `web/test/load.web.ts` in Chrome and Firefox
- [x] P5-C3 Overview: `cli/core/overview.ts`, `web/test/load.web.ts` in Chrome and Firefox
- [x] P5-C4 Finding: `web/app/screens/finding.tsx`, `web/test/load.web.ts` in Chrome and Firefox
- [x] P5-C5 About this data: `web/app/screens/data.tsx`
- [x] P5-C6 Token addresses, registry mark, untrusted text: `web/app/parts.tsx`; a symbol with HTML in it stays text: `web/test/load.web.ts` in Chrome and Firefox
- [x] P5-D1 Wallet connection and its eight cases: `cli/test/send.test.ts` (17 cases), `web/test/fix.web.ts` in Chrome and Firefox
- [x] P5-D2 Fix screen: `cli/test/send.test.ts` (17 cases), `web/test/fix.web.ts` in Chrome and Firefox
- [x] P5-D3 Overview updates without a reload: `cli/test/send.test.ts` (17 cases), `web/test/fix.web.ts` in Chrome and Firefox
- [x] P5-D4 Copy the unsigned call: `cli/test/send.test.ts` (17 cases), `web/test/fix.web.ts` in Chrome and Firefox. Not tested with any multisig product, and the page says so
- [x] P5-E1 Payments list and "Read amount": `cli/core/payments.ts`, `web/app/screens/payments.tsx`, `web/app/read.ts`; `web/test/pay.web.ts` in Chrome and Firefox. The SDK gets no place to keep a decrypted value
- [x] P5-E2 Who refused: `cli/core/refusal.ts`, `cli/test/choose.test.ts`; `web/test/pay.web.ts` in Chrome and Firefox with the real SDK and the relayer's recorded answer
- [x] P5-E3 Disclose a total by date: `cli/core/choose.ts` (also used by the command line), `cli/core/total.ts`, `cli/test/choose.test.ts`, `cli/test/total.test.ts`; `web/test/pay.web.ts` in Chrome and Firefox
- [x] P5-E4 Auditor page: `web/app/screens/total.tsx`, `cli/test/total.test.ts`; `web/test/pay.web.ts` in Chrome and Firefox. No verdict if the history has a hole
- [x] P5-F1 Practice mode: `cli/core/practice.ts`, `web/app/screens/practice.tsx`; `web/test/practice.web.ts` in Chrome and Firefox. The permission goes to the hash of a sentence and ends by itself after an hour
- [x] P5-G1 Light, dark, phone, keyboard, contrast: `web/test/shots.web.ts` (72 pictures; width, squeezed text, contrast, names), `web/test/quality.web.ts` in Chrome and Firefox
- [x] P5-G2 Design: every screen looked at in `reports/screens/`; system fonts, no logo of Zama or BNB Chain, no gradient
- [x] P5-G3 Privacy and content security policy: `web/test/quality.web.ts` (only the listed hosts are asked) in Chrome and Firefox
- [x] P5-G4 Browser tests in Chrome and Firefox, screenshots: `web/test/*.web.ts`; live flow in both: `web/test/live.ts`, `reports/p5-live.json`; page against command line: `web/test/same.ts`
- [x] P5-G5 docs/MANUAL_TEST.md: 15 steps. Not run with a real MetaMask yet

## P6 Corrections, public site, audit
- [x] P6-S1 Treasury for the MetaMask test: `docs/MANUAL_TEST.md` names it, `data/seed.json` reserves it, and no command sends from it (`refuseReserved` in `cli/lib/live.ts`)
- [x] P6-S2 Public site and workflow runs checked: the push run 51137934894 succeeded, nothing to repair; no scheduled run so far (GATE6.md)
- [x] P6-A1 Compressed site files, simulated 31 January, warnings before the limits: ADR-017, `reports/p6-size.json`, `cli/test/{pack,limits,site,load}.test.ts`, `web/test/load.web.ts`
- [x] P6-A2 No false COMPLETE: ADR-018, `cli/test/total.test.ts` ("a hidden payment never gives COMPLETE"), `web/test/pay.web.ts`
- [x] P6-A3 A token outside Zama's list changes the verdict: ADR-018, `cli/test/total.test.ts`, `web/test/pay.web.ts` (page and form)
- [x] P6-A4 Who refused, who confirmed: `web/app/screens/total.tsx`, `web/app/status.tsx`, `web/test/pay.web.ts`
- [x] P6-A5 Demo line on every SHOWCASE screen: `DemoLine` in `web/app/parts.tsx`, `web/test/pay.web.ts` opens 6 screens by direct link
- [x] P6-B1 The real site in Chrome and Firefox: live flow, load times, SHOWCASE, and the command line's hash 8 of 8 times in both browsers at block 150,125,819 (`docs/reports/P7_SITE.md`, `reports/p6-live.json`)
- [x] P6-B2 Three scheduled runs in a row: 23 Dec, 12:24, 19:20 and 23:51 UTC (runs 51331462468, 51417424853, 51467469347). GitHub starts few of the planned ones: 3 of 45 up to 22:18 UTC
- [x] P6-B3 "Ask Zama's network anyway": `cli/core/anyway.ts`, `web/app/read.ts`, `web/test/pay.web.ts`; the real relayer refuses in Chrome and Firefox (`reports/p6-live.json`)
- [x] P6-C1 Audit: contract, 7 findings, none that the contract could block: ADR-019, `test/ScopedDisclosureLimits.t.sol`, `web/test/pay.web.ts`
- [x] P6-C2 Audit: scanner, 18 findings: ADR-020, `cli/test/audit-scanner.test.ts`
- [x] P6-C3 Audit: fixes and wallet, 22 findings and 1 of our own: ADR-022, `cli/test/{audit-fixes,audit-create,audit-held}.test.ts`, `web/test/audit-fixes.web.ts`
- [x] P6-C4 Audit: page, 19 findings: ADR-023, `cli/test/audit-page.test.ts`, `web/test/audit-page.web.ts`
- [x] P6-C5 Audit: data job and workflow, 14 findings: ADR-021, `cli/test/audit-job.test.ts`
- [x] P6-C6 Audit: dependencies, 7 findings, no known problem in 152 packages: ADR-024, `cli/test/build-check.test.ts`
- [x] P6-D1 README: new, live link, picture, 3 results, quick start; every command run in a clean clone on a path with a space
- [x] P6-D2 Every number and claim checked against its source; corrections at the end of `docs/reports/GATE{3,4,5}.md`; five sentences of the page corrected (`web/test/audit-page.web.ts`)
- [x] P6-D3 Threat model: `docs/THREAT_MODEL.md`, no outside audit said plainly
- [x] P6-D4 Contract source verified in public: Sourcify, creation and runtime match, ledger
- [x] P6-D5 Acceptance criteria: evidence table in `docs/SPEC.md`; `verify` PASS for 8 of 8, 0 mismatches; 8 of 8 tampered runs FAIL (`reports/`)
- [x] P6-E1 Everything again, in a clean clone on a path with a space: summary lines in `docs/reports/GATE6.md`; three mistakes found and fixed; no secret in the full history
- [x] P6-E2 Tag v1.0.0-rc1, local. From here on only bug fixes

## P7 Drafts and the failed run, 23 Dec
- [x] P7-A1 The failed scheduled run 51201462760: cause LIKELY a provider that did not answer, UNKNOWN which one; replayed on `df047d6` and on `main` (`docs/reports/P7_DRAFTS.md`)
- [x] P7-A2 One missing provider no longer stops the job, and thirdweb with PublicNode missing does not either: ADR-025, `cli/test/audit-job.test.ts`
- [x] P7-A3 A failed run says why in an annotation that needs no sign-in: `cli/lib/annotate.ts`, `cli/test/annotate.test.ts`, `cli/test/site.test.ts`
- [x] P7-A4 Two planned times an hour, after counting the questions of a run: ledger, Q
- [x] P7-A5 `npm test` five times in a row: 5 of 5 green, 543 tests each
- [x] P7-A6 Correction in `docs/reports/GATE6.md`
- [x] P7-B The sentence about money in two totals, page and command line: ADR-019 point 5, `web/test/pay.web.ts`, `cli/test/audit-create.test.ts`
- [x] P7-C1 Video script, every click rehearsed on RECORDING_8 with a stand-in wallet: `docs/submission/DEMO.md`, `reports/p7-rehearsal.json`
- [x] P7-C2 X thread: `docs/submission/X_THREAD.md`, counted by `docs/submission/count.mjs`
- [x] P7-C3 HackQuest form: `docs/submission/HACKQUEST.md`; every claim in `docs/submission/CLAIMS.md`
- [x] P7-C4 A fresh agent tried to disprove every claim: 27 points, all corrected (`docs/reports/P7_DRAFTS.md`)
- [x] P7-D1 The push of `cf578cb` failed (run 51254062171, `npm test`): one test read a file that is not in git. Fixed, with a second test that depended on the computer's speed. Every step of the workflow up to the upload then passed in a clean clone (`docs/reports/P7_DRAFTS.md`, correction)
- [x] P7-D2 The push of `26144f8` worked (run 51279136452); a judge's first visit was up to date 5 of 5 times, after 3.9 to 6.0 s: `docs/reports/P7_SITE.md`
- [x] P7-D3 An address that gets its code later becomes a contract in the published data too: `cli/lib/meta.ts`, `cli/test/site.test.ts`. The corrected job gives the command line's hash 8 of 8 times in both browsers
- [x] P7-D4 The row of a payment keeps its shape in every state: `web/app/style.css`, `web/test/rows.web.ts` (Chrome and Firefox)
- [x] P7-D5 No test judges speed by one measurement: `cli/test/growth.ts`; the original slow code still fails
- [x] P7-D6 The push of `89f7619` worked (run 51294833534), and the corrected data and row are live: `docs/reports/P7_SITE.md`
- [x] P7-D7 A visit asks a third of the questions, so the page no longer turns slow or red when the saved history is 3 to 7 hours old: `cli/core/load.ts`, `cli/test/load.test.ts`; 4.1 s and 5.7 s with the real providers. Live since 23 Dec, 23:04 UTC
- [x] P7-D The real site: `docs/reports/P7_SITE.md`
- [x] P7-E1 Samyaak's MetaMask test recorded, the guide corrected: `docs/MANUAL_TEST.md`. Open: steps 7 and 9, and the text of MetaMask's red sign
- [x] P7-F The second audit: nine agents, the findings corrected with tests, what stays open: `docs/reports/P7_AUDIT.md`, ADR-026
- [ ] P7-E The open steps of the MetaMask test, video, X post, form: Samyaak
