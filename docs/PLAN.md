# Plan

Deadline: 15 Jan 2027, 23:59 UTC (16 Jan, 05:29 IST). Target: submit 14 Jan. Zama track only.

| Phase | Dates | Goal | Gate |
|---|---|---|---|
| P0 | 22-23 Dec | Repo, docs, pins, fact ledger | |
| P1 | 23-25 Dec | Log spike and permission spike, live | GATE 1 |
| P2 | 26-28 Dec | Reducer, exposure map, verify, tamper tests | GATE 2: 0 mismatches |
| P3 | 29-31 Dec (started 22 Dec) | Corrections to P2, ScopedDisclosure contract, seeded demo treasury | GATE 3 |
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

## P3 Corrections, ScopedDisclosure, demo treasury
Source: the owner's P3 brief of 22 Dec, which replaced the first version of this section after an outside review of P2.

### Part A: corrections to P2, before anything else
| ID | Task | Test |
|---|---|---|
| P3-A1 | A token contract is EXPECTED only on its own values. Another token that can read a value is REVIEW | the attack: a contract gives itself access to a real amount, then sends the holder one fake transfer |
| P3-A2 | Real independence: whole blocks from the provider that did not build the tape; `verify` extends the events in memory to a recent finalized block and adds a checkpoint there, answered by that provider; no independent checkpoint means INCOMPLETE | offline tests of the verdict; live run; ADR |
| P3-A3 | The headline words transfers and balances, current balance and app values separately | `0x143b…` must not say "can read your amounts" |
| P3-A4 | The full verdict, offline, for every event type and all four changes | drop, alter, duplicate, reorder on allow, public, delegate, revoke, operator, observer, transfer |
| P3-A5 | Distinct pairs reported apart from repeats across blocks | never headline the repeated total |
| P3-A6 | `heimdall stats`, from the tape alone, without our own wallets | labelled testnet |
| P3-A7 | MIT LICENSE; the 5 holders rerun at the old pinned block; "Corrections" in GATE2.md with old and new hashes | |

### Part B: `src/ScopedDisclosure.sol`
| ID | Task | Test |
|---|---|---|
| P3-B1 | Open (auditor, token, direction, first block, last block, public label), add in batches, close. Closing gives the total to the auditor and the holder. Nothing changes afterwards | Foundry |
| P3-B2 | Refusals: not the holder; cannot read the amount; auditor is zero or the holder; fewer than 2 amounts, a repeat, an empty handle; an amount this holder already used for this auditor; an amount the auditor can already read or that is public; any total this contract ever made | one test per rule |
| P3-B3 | No way to re-share | a test that lists every `Allowed` event the contract causes |
| P3-B4 | Fuzz over random splits; the reused-total attack, same and different auditor; 64-bit overflow | Foundry |
| P3-B5 | Gas and FHE limits with the new checks | local and live |
| P3-B6 | `disclosure create`, `disclosure check <id>`: COMPLETE, or what is missing or extra | one with a payment left out must be caught |
| P3-B7 | Live: 3 or more payments, 2 batches; the auditor reads the total only; reusing an old total reverts | transaction hashes |
| P3-B8 | Limits written down | SPEC |

### Part C: seeded demo treasury
| ID | Task | Test |
|---|---|---|
| P3-C1 | `seed` makes SHOWCASE (stays exposed, expiries after 31 March 2027) and RECORDING (for the live revoke, a new one at any time) | |
| P3-C2 | Planted: operator without expiry, operator with a limit (vendored from OpenZeppelin `bc5919b`), one-contract delegate, wildcard delegate, token-level reader, ex-observer, direct grant to an auditor, re-share, app self-grant, public amount, the A1 attack | |
| P3-C3 | Payments in RECORDING that nobody has decrypted | |
| P3-C4 | A labels file, marked "seeded demo" | |
| P3-C5 | `tape update`, then `scan` finds every planted item and nothing unexplained; `verify` passes on both; live tamper runs on SHOWCASE for a delegation, a revoke, an operator and a public event | |

**GATE 3**, GO only if all hold:
1. the A1 attack is shown as REVIEW, offline and live;
2. the total equals the sum, and the auditor is refused on every single payment and running total;
3. every refusal rule in B2 has a passing test;
4. `disclosure check` returns COMPLETE for the real one, and catches one with a payment left out;
5. `scan` finds every planted exposure, or a documented fixture covers the operator limit;
6. `verify` passes with 0 mismatches and at least 1 independent checkpoint;
7. a fresh clone reproduces the new scan hashes.

## P4 Fix flows, 1 to 3 Jan
Wallet-independent logic first, so that P5's web app can use the same code. Live tests use RECORDING treasuries. Nothing in P4 touches SHOWCASE.

| ID | Task | Test |
|---|---|---|
| P4-T1 | `fix plan <address>`: every finding becomes one of three. **You can end this:** the exact call (`setOperator` with an expiry of 0, in both token layouts; `revokeDelegationForUserDecryption`). **Only someone else can:** token-level readers, delegates of other readers. **Cannot be undone:** permanent grants and public amounts, with what still helps (only future amounts can be protected) | offline, one per exposure type; the calldata of both layouts against the compiled contracts |
| P4-T2 | A guard before sending: chain 97, the signer is the holder, the finding is still true on chain now, and the account is not SHOWCASE. The ACL allows one change per delegation and block, so an equal pending change is refused | offline, one per refusal |
| P4-T3 | `fix apply`: send, wait for the receipt, then ask the chain through a provider that did not build the tape whether the access is gone. "Fixed" is only said after that answer | offline with a mock chain; live |
| P4-T4 | Live on a RECORDING treasury: the bookkeeper reads one payment that nobody has decrypted; revoke; it is refused on another new payment, by the SDK and by the relayer. The same for the wildcard delegate | transaction hashes, block of the revoke |
| P4-T5 | Live: the operator moves 1 token before the revoke; its next transfer reverts after it. The limited operator likewise | transaction hashes |
| P4-T6 | Broad access replaced: end a delegation, then give the same auditor a total with `disclosure create`, and `disclosure check` says COMPLETE without a warning | live |
| P4-T7 | `scan` after the fixes, on events up to a recent block: the ended access is gone, everything else is unchanged; `verify` passes | live |

**GATE 4**, GO only if all hold: a delegate reads before the revoke and is refused after it, on amounts nobody had decrypted; an operator cannot move tokens after the revoke; no fix ever claims to undo a permanent grant; every guard has a passing test; `verify` passes on the fixed treasury.

## P5 Web app
Connect a wallet or paste an address; plain-language findings; one-click fixes; light, dark and phone. Static, on GitHub Pages.

## P6 Audit
Full audit, clean-clone reproduction, every acceptance criterion in SPEC.md re-run. Freeze on 10 Jan.

## P7 Submission
README, threat model, "what stays encrypted, who can decrypt" table, 3-minute demo script, X thread.
