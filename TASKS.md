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
- [ ] P3-B1 `ScopedDisclosure`: open, add, close
- [ ] P3-B2 Every refusal rule
- [ ] P3-B3 No way to re-share
- [ ] P3-B4 Fuzz, reused total, overflow
- [ ] P3-B5 Gas and FHE limits
- [ ] P3-B6 `disclosure create` and `disclosure check`
- [ ] P3-B7 Live run
- [ ] P3-B8 Limits documented
- [ ] P3-C1 `seed`: SHOWCASE and RECORDING
- [ ] P3-C2 Planted exposures
- [ ] P3-C3 Undecrypted payments in RECORDING
- [ ] P3-C4 Labels file
- [ ] P3-C5 Scan, verify, live tamper runs
