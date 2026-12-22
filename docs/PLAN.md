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
| P6 | 9-10 Jan (started 23 Dec) | Corrections, public site, audit | GATE 6, FEATURE FREEZE |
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
From the owner's brief of 22 Dec 2026, after GATE 4. The user is a company treasurer, not a developer. Every result comes from the pure code in `cli/core`; the web code holds no second version of a rule. Live tests use a new treasury (`seed make recording`), never SHOWCASE or RECORDING_2.

### Part A: corrections, failing test first
| ID | Task | Test |
|---|---|---|
| P5-A1 | An operator or an observer on a token the holder never held is shown and can be ended, worded "can move any X you receive later", and counted apart from operators that can move tokens today | `scan`, `fix plan`, real wallets changed; what `verify` covers is said exactly (ADR-012) |
| P5-A2 | A value that reached the holder after the snapshot may be older than the snapshot. If it is not proven new, the page says that earlier readers appear after the next refresh, and never "only you" | an old and a new value; "cannot be checked" counts as old |

### Part B: data job and first publish
| ID | Task | Test |
|---|---|---|
| P5-B1 | One command, run hourly by GitHub: extend the last published history, cut the holder files, build, publish without a commit | the whole job locally |
| P5-B2 | It refuses to publish if a hash is wrong, the second provider's list differs, or an event disappears. The old site stays | tampered data, each kind |
| P5-B3 | Keyless RPCs only, if they are enough | the job without `.env` |
| P5-B4 | Relative paths, so that the site works under any repository name | served under `/Heimdall/` and under another path |
| P5-B5 | Secret check over every object in the git history | `cli/spikes/history-secrets.ts` |
| P5-B6 | Minimal page, merged into local main, message "PUSH NOW" | |

### Part C: loader and read-only screens
| ID | Task |
|---|---|
| P5-C1 | Loader: holder file, new events, fallback provider, live check of each finding on screen. Handles: no holder file, mixed-case address, contract, very large wallet, old data, every provider failing. A wallet missing from the snapshot still shows permissions given since, on any known token |
| P5-C2 | Start: paste an address, connect a wallet, or the demo treasury |
| P5-C3 | Overview: headline about action; can move; can read new payments (standing permissions only); can read only past amounts (history, not a task); totals disclosed and values that may belong to others |
| P5-C4 | Finding: what, why, the proving transaction, what helps |
| P5-C5 | About this data. The page never shows PASS |
| P5-C6 | Token addresses next to symbols, tokens from Zama's registry marked, labels and symbols treated as untrusted text |

### Part D: wallet and fixes
| ID | Task |
|---|---|
| P5-D1 | EIP-6963 wallets, switch to chain 97. Wrong account, wrong chain, account changed halfway, rejected, pending, dropped, reverted, reloaded while waiting |
| P5-D2 | Fix: plain English, one click, progress, "Ended, confirmed by ..." or NOT CONFIRMED, and what the account can still do. Every guard of `cli/core/fix.ts` |
| P5-D3 | The overview updates without a reload |
| P5-D4 | The unsigned call can be copied for a multisig. No product is named unless tested |

### Part E: payments and disclosure
| ID | Task |
|---|---|
| P5-E1 | Payments list, "encrypted" instead of an amount, "Read amount" as the holder or as a delegate |
| P5-E2 | A refusal says who refused: the SDK's check of the ACL, or the relayer. Decrypted amounts live in memory only |
| P5-E3 | Payment selection moves into `cli/core`. Disclose a total by date; payments the auditor may know are refused, and the period since its access ended is offered |
| P5-E4 | Auditor page from a link with public data only. Only disclosure contracts known by address |

### Part F: practice mode, if small
P5-F1: the visitor gives an address that nobody controls a permission on a testnet token, sees it found, and ends it.

### Part G: quality
| ID | Task |
|---|---|
| P5-G1 | Light, dark, phone; keyboard, focus, contrast, names for screen readers; never colour alone |
| P5-G2 | Calm and specific design, no jargon on the first screen, no logos that suggest endorsement |
| P5-G3 | No analytics or outside files, SDK telemetry off, a content security policy with only the needed hosts; the page says who can see which address is looked up |
| P5-G4 | Browser tests in Chrome and Firefox for every screen and every error in C1, D1 and E2, plus the live flow; screenshots of every screen |
| P5-G5 | `docs/MANUAL_TEST.md`: at most 15 steps with a real MetaMask |

If late, cut in this order: practice mode, visual polish, multisig copy. **Never cut:** the live revoke, the refusal, the honest data messages.

**GATE 5**, GO only if all hold:
1. A1 and A2 are fixed, with tests and the number of real wallets changed;
2. the page gives the CLI's scan hash for the 8 known addresses at the same block;
3. in a real browser engine: a delegate reads, the holder ends its access, the delegate is refused, the overview updates;
4. a total is disclosed and read through the auditor page, and a single payment is refused;
5. every error in C1 and D1 has a passing test and a clear message;
6. the data job runs from start to finish locally, and refuses tampered data;
7. no secret in the build or in the full git history;
8. no screen claims more than was checked.

Listed apart as NOT YET PROVEN, because they need a push or a real wallet: the public site, the scheduled job on GitHub, MetaMask.

## P6 Corrections, public site, audit
From the owner's brief of 23 Dec 2026, after GATE 5 and a second outside review. No new features except B3. At most 3 pushes. Never send from SHOWCASE or from the MetaMask treasury; RECORDING_2 stays untouched.

### Start
| ID | Task |
|---|---|
| P6-S1 | One new treasury for the owner's MetaMask test, named in `docs/MANUAL_TEST.md`. Message "METAMASK READY", then nothing is ever sent from it |
| P6-S2 | The public site and the workflow runs, through GitHub's public API |

### Part A: corrections, failing test first
| ID | Task | Test |
|---|---|---|
| P6-A1 | Site size: compressed files, decompressed in the browser, with a clear message where that is impossible. The history of 31 January simulated at the last day's growth and at double: under 300 MB and under 20 minutes. The job warns well before any limit | the simulation as a command; browser tests |
| P6-A2 | No COMPLETE for a period that only one provider has reported. A second provider confirms the holder's transfers of that token, or the page says up to which block they are confirmed | p1, p2, p3 with p2 left out |
| P6-A3 | A token that is not in Zama's list, or an unreadable list, changes the verdict itself: address shown, not green. Page, form and `disclosure check`. Our demo tokens are no exception | a token that copies the name |
| P6-A4 | Every sentence that names who refused or who confirmed says what really happens | text tests |
| P6-A5 | SHOWCASE has a demo line at the top of every screen, by direct link too | browser test on every screen |

### Part B: the public site
| ID | Task |
|---|---|
| P6-B1 | On the real site in Chrome and Firefox: 8 scan hashes, SHOWCASE, a wallet without history, the live flow on a new treasury, load times |
| P6-B2 | At least 3 scheduled runs in a row: delays, refusals, run times |
| P6-B3 | "Ask Zama's network anyway" after a refusal by the SDK's check. Never a cached amount. If not clean after 2 approaches: one CLI command instead |

### Part C: audit by separate sub-agents
They did not write the code and have not read the gate reports. Each claim needs a failing test and is checked before anything changes.
| ID | Part |
|---|---|
| P6-C1 | The contract: learn a single payment, block a holder, make a false total |
| P6-C2 | The scanner: hide access, or accuse a normal account |
| P6-C3 | Fixes and wallet code: wrong account, chain or call; a false "ended" |
| P6-C4 | The page: links, labels, symbols, lying providers, content security policy |
| P6-C5 | The data job and workflow: one bad provider, a bad published copy, a stranger's pull request |
| P6-C6 | Dependencies: known problems, unused packages |

### Part D: truth in every text
| ID | Task |
|---|---|
| P6-D1 | README: live link, picture, 3 main results, 2-minute quick start; every command from a clean clone |
| P6-D2 | Every number and claim against its source. Gate reports get corrections, never rewrites |
| P6-D3 | `docs/THREAT_MODEL.md` |
| P6-D4 | Source of ScopedDisclosure version 2 verified in public, if that works without a key |
| P6-D5 | Every acceptance criterion again; `verify` on SHOWCASE, RECORDING_1 and RECORDING_2 |

### Part E: freeze
P6-E1: everything again, clean clone and secret check included. P6-E2: local tag `v1.0.0-rc1`, then only bug fixes.

**GATE 6**, GO only if all hold:
1. A1 to A5 are fixed with tests, and the simulated history of 31 January stays inside the limits;
2. a hidden payment and a fake token can no longer give a green COMPLETE;
3. no open audit finding that could leak an amount, send a wrong call, or show a false "ended" or "complete";
4. every README command works in a clean clone;
5. every acceptance criterion has current evidence;
6. B1 passes on the real site and 3 scheduled runs worked.

## P7 Submission
"What stays encrypted, who can decrypt" table, 3-minute demo script, video, X thread, HackQuest form.
