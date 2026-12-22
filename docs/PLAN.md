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

## P4 Corrections, disclosure version 2, fix flows, web risk test
From the owner's brief of 22 Dec 2026, after an outside review of P3. Nothing here ever sends from SHOWCASE. RECORDING_2 stays untouched for the video.

### Part A: corrections
| ID | Task | Test |
|---|---|---|
| P4-A1 | An account that put the token into the contract that paid the holder gets its own reason ("probably your payer"). Still REVIEW: anyone can send tokens to a contract | the real example `0x8fdf5c1e…83f7`; an account that funded only afterwards must not get the reason |
| P4-A2 | `stats`: how concentrated every number is, probable payers apart, wallets apart from contracts. No share without that context | confirm or correct "334 of 532" |
| P4-A3 | Values that another wallet got first are named in the summary: how many, which apps, and that Heimdall cannot tell whose they are. Never "only you" when there are any. They stay out of the REVIEW count | number of real wallets that change |
| P4-A4 | The ex-delegate warning compares each payment with the time the delegation was active, expiry included. `disclosure create` refuses if the auditor could have read one, unless told otherwise | before, during, after, expiry second, wildcard |

### Part B: ScopedDisclosure version 2
| ID | Task | Test |
|---|---|---|
| P4-B1 | `cancel(id)` for a disclosure that is not closed. Never reopened, running total stays unreadable, amounts usable again. No loop | cannot leak a payment or get around a rule |
| P4-B2 | `disclose(...)`: open, add and close in one transaction, same checks | |
| P4-B3 | Every existing test on both routes, fuzz and `Allowed` list included; gas and largest batch again | Foundry, live |
| P4-B4 | Deployed. The old address stays on record and works with `disclosure check` | live |

### Part C: fix flows
| ID | Task | Test |
|---|---|---|
| P4-C1 | A pure module without Node imports that returns unsigned calls (chain, to, data) and plain text, for the CLI, the web app and a multisig | offline; an import check |
| P4-C2 | `fix plan <address>`: "you can end this", "only someone else can", "cannot be undone", and what still helps | one per exposure type; calldata against the compiled contracts |
| P4-C3 | "Fixed" is exact: after a fix, list what the account can still read or move by any other path, and say that amounts already decrypted stay known | an account with a one-contract and a wildcard delegation |
| P4-C4 | Guards: chain 97, signer is the holder, the finding is still true, never SHOWCASE, no second change to a delegation in one block | one per refusal |
| P4-C5 | `fix apply`: send, wait, then ask a provider that did not build the tape | offline and live |
| P4-C6 | Live on RECORDING_1: both delegates read before the revoke and are refused after it, on amounts nobody had decrypted; both operators move 1 token before and revert after; seconds from revoke to refusal | transaction hashes |
| P4-C7 | Broad access replaced: end access, then new payments, then disclose only the new period. Control: the period before the revoke is refused | live |
| P4-C8 | Scan and verify afterwards | live |

### Part D: web risk test, no design work
| ID | Task |
|---|---|
| P4-D1 | A minimal static page under a subpath, without custom headers, in headless Chrome |
| P4-D2 | In the browser: load Zama's SDK, decrypt as the holder, revoke, show the delegate refused. The test wallet is injected by the test runner. A check searches the build for keys and RPC URLs |
| P4-D3 | If cross-origin isolation is needed: single-thread mode, then a service worker. Load time and size |
| P4-D4 | A keyless RPC with CORS for views and unfiltered ACL logs; time for 1 hour and 24 hours of blocks |
| P4-D5 | The scan code in the browser gives the CLI's result |
| P4-D6 | ADR-011 updated: hosting, RPCs, refresh, what the page says when its data is old, and what it did not check |

**GATE 4**, GO only if all hold:
1. A1 to A4 are fixed, with tests and the number of real wallets that changed;
2. cancel and one-transaction disclosure pass every refusal and attack test, and work live;
3. a delegate reads before the revoke and is refused after it, on amounts nobody had decrypted;
4. an operator cannot move tokens after the revoke;
5. no text claims to undo a permanent grant or to protect payments that were already readable;
6. every guard has a passing test;
7. `verify` passes on the fixed treasury with at least 1 independent checkpoint;
8. D2 works in a real browser engine, or the exact blocker and a proven alternative are documented.

## P5 Web app
Connect a wallet or paste an address; plain-language findings; one-click fixes; light, dark and phone. Static, on GitHub Pages.

The 7 screens and the 6 steps, in order, are at the end of `docs/reports/GATE4.md`. Hosting, RPCs and data refresh are decided in ADR-011.

## P6 Audit
Full audit, clean-clone reproduction, every acceptance criterion in SPEC.md re-run. Freeze on 10 Jan.

## P7 Submission
README, threat model, "what stays encrypted, who can decrypt" table, 3-minute demo script, X thread.
