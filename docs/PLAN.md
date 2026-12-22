# Plan

Deadline: 15 Jan 2027, 23:59 UTC (16 Jan, 05:29 IST). Target: submit 14 Jan. Zama track only.

| Phase | Dates | Goal | Gate |
|---|---|---|---|
| P0 | 22-23 Dec | Repo, docs, pins, fact ledger | |
| P1 | 23-25 Dec | Log spike and permission spike, live | GATE 1 |
| P2 | 26-28 Dec | Reducer, exposure map, verify, tamper tests | GATE 2: 0 mismatches |
| P3 | 29-31 Dec | ScopedDisclosure contract, seeded demo treasury | GATE 3 |
| P4 | 1-3 Jan | Fix flows | |
| P5 | 4-8 Jan | Web app on GitHub Pages | |
| P6 | 9-10 Jan | Audit, clean-clone check | FEATURE FREEZE 10 Jan |
| P7 | 11-14 Jan | README, threat model, demo, submission | Submit 14 Jan |

If late, cut in this order: Sepolia scan, Claude Code skill, claims-vs-chain mode, re-shares beyond one hop, UI polish. **Never cut:** verify, tamper tests, live revoke.

## P0 Setup
| ID | Task | Test |
|---|---|---|
| P0-T1 | TypeScript and Foundry toolchain from Zama's pins | `npm run lint`, `npm test`, `forge test` |
| P0-T2 | Port the fetcher, range ledger, hashing and logging from Janus | `cli/test/logs.test.ts` |
| P0-T3 | Event decoders for the ACL and both token layouts | `cli/test/abi.test.ts` |
| P0-T4 | Fact ledger against the deployed contracts | `heimdall facts` |
| P0-T5 | CLAUDE.md, PLAN, SPEC, DECISIONS, TASKS | review |

## P1 Live spikes
| ID | Task | Test |
|---|---|---|
| P1-T1 | RPC probe and history guard | `heimdall rpc probe` exits 0 |
| P1-T2 | Decode 100+ real ACL logs; event layouts of cUSDCMock | `heimdall facts` |
| P1-T3 | Measure a full scan against a caller-filtered scan; run the filtered scan on one real address | measured calls and bytes |
| P1-T4 | Generate wallets, get funded | balance on chain 97 |
| P1-T5 | (a) holder decrypts its own transfer; (b) `ACL.allow` straight from a wallet; (c) contract sum that only the auditor decrypts | transaction hashes |
| P1-T6 | (d) most handles per transaction: sequential, balanced tree, native `FHE.sum` | hashes of the largest success and first failure |
| P1-T7 | (e) delegate, decrypt, revoke, decrypt again, with timing; (f) whether `allow()` survives everything | transaction hashes |

**GATE 1:** (a) to (f) answered with hashes, call estimates measured, GO or NO-GO. If (b) or (c) fails, prove the disclosure-account fallback and record an ADR.

## P2 Reducer, map, verify
| ID | Task | Test |
|---|---|---|
| P2-T1 | Tape: full ACL history plus token events, hashed, pinned to a finalized block, with incremental update | no gaps; hash checked on load; works without an RPC |
| P2-T2 | Reducer: grants, public handles, delegations, operators, observers, deny list | unit tests per event; same result at any block however it is replayed |
| P2-T3 | Exposure map for one holder: operators, delegates, token-level readers (ADR-006), permanent access, public handles | fixtures for every finding type |
| P2-T4 | Classify every entry as EXPECTED or REVIEW, with a reason | fixtures; a fake token cannot make an account look expected |
| P2-T5 | `verify` at 10+ checkpoints and 1,000+ pairs, never-granted pairs and the 19 self-grants included | 0 mismatches |
| P2-T6 | Second RPC compared log by log, and sampled blocks compared through receipts | identical sets |
| P2-T7 | Tamper tests: drop, alter, duplicate or reorder one event | verify FAILS and names the event |
| P2-T8 | CLI `scan` and `verify`, run on 5 real holders | reports in `reports/` |
| P2-T9 | Report with canonical hash | fresh clone gives the same hash |

**GATE 2:** 0 mismatches, every tamper test fails verify, and a fresh clone reproduces the report hash.

## P3 ScopedDisclosure and demo treasury
| ID | Task | Test |
|---|---|---|
| P3-T1 | `ScopedDisclosure`: sum handles, allow the total to one auditor, no way to re-share | Foundry tests, including a check that no other `allow` path exists |
| P3-T2 | Batching up to the limit found in P1-T6 | live transaction at the limit |
| P3-T3 | Seed script that plants every exposure type, the wildcard delegation included, all labelled as seeded (ADR-007) | scanner finds all of them |

**GATE 3:** the auditor decrypts the period total, it equals the sum of the transfers, and the auditor cannot decrypt any single transfer.

## P4 Fix flows
Revoke operator, revoke delegation, scoped disclosure. Test: the delegate decrypts before the revoke and cannot after.

## P5 Web app
Connect a wallet or paste an address; plain-language findings; one-click fixes; light, dark and phone. Static, on GitHub Pages.

## P6 Audit
Full audit, clean-clone reproduction, every acceptance criterion in SPEC.md re-run. Freeze on 10 Jan.

## P7 Submission
README, threat model, "what stays encrypted, who can decrypt" table, 3-minute demo script, X thread.
