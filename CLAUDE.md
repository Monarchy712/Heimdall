**What Heimdall is.** A treasury confidentiality control panel for holders of ERC-7984 confidential tokens on BNB Chain testnet. It answers two questions: who can move my tokens, and who can read my encrypted amounts? It rebuilds the answer from full event history, proves the rebuild matches the chain's own view functions with zero mismatches, and lets the holder fix problems. Tagline: "See who can see."

**What Heimdall is not.** Payroll, invoices, an AI agent, a backend or database, a mobile app, an auto-revoke bot, or a tool that hides addresses or timing. It never sends mainnet transactions.

**Where things are.** `docs/SPEC.md` (what to build), `docs/PLAN.md` (phases and gates), `docs/DECISIONS.md` (ADRs), `docs/VERIFICATION_LEDGER.md` (facts with evidence), `docs/THREAT_MODEL.md` (what is protected, what is not), `TASKS.md` (status). `docs/research/DECISION.MD` is the original report. It uses the old name "Sightline", must not be edited, and loses to SPEC.md wherever they differ.

**Architectural constraints.** Change these only with an ADR.
1. The reducer is a pure function from ordered events to state. No RPC calls, clock or randomness inside it.
2. Order is (block, transaction index, log index).
3. No tolerances in `verify`. One mismatch is a FAIL with full details.
4. Verification needs pairs that were never granted, and a second, independent fetch path. Checking only pairs found in events is circular.
5. Scan the whole ACL. Never filter grants by caller: that misses real grants (ADR-005).
6. A scan counts only if the RPC passes the history guard before and after it (ADR-003).
7. An unknown ACL event is an error, never skipped.
8. The readers of a handle are the accounts allowed on it plus the active delegates of those accounts, token contracts included (ADR-004).
9. Support both OpenZeppelin event layouts, detected from topic0. Never say an operator can take everything if it has a limit.
10. Leftover access means an ex-observer or auditor granted through `allow()`, not an ex-delegate: live tests proved both (`docs/reports/GATE1.md`).
11. Token-level readers are their own section, shown even when empty (ADR-006). A seeded example is always labelled as seeded (ADR-007).
12. Never claim that Zama's SDK misses wildcard delegations. It checks them for a known pair; Heimdall lists the unknown ones.
13. `verify` says PASS only if providers that did not build the tape confirmed the event list and answered at least one checkpoint. If they cannot answer, the verdict is INCOMPLETE, exit 3 (ADR-010, ADR-012).
14. A delegation is over in the second it expires. An operator is still active in that second (ledger).
15. ScopedDisclosure needs at least 2 different amounts, and never the same amount twice for one auditor (`docs/PLAN.md`, P3).
16. A fix counts as ended only after a provider that supplied no part of the history says so. Never say that an account is "fixed": list what it can still move or read, from a new reading made after the fix (ADR-015, ADR-022).
17. `cli/core` has no Node import except in `tape.ts`: the web page runs the same code (`cli/test/pure.test.ts`).

**Conventions.**
- TypeScript: strict, ESM, bigint for chain values, decimal strings in JSON. JSON on stdout, JSON-lines logs on stderr, one plain conclusion line on a terminal.
- Solidity 0.8.27, custom errors, `forge fmt`, tests named `test_*` and `testFuzz_*`.
- Dependencies are pinned to exact versions.
- Exit codes: 0 ok, 1 usage, 2 failed, 3 the RPC cannot support the command.

**Testing.**
- TypeScript changes: `npm run lint` and `npm test`. Solidity changes: `forge test`. They are independent, so run them at the same time.
- Make slow commands finish sooner. Still run every test and check you normally would, just as often, including the slow ones. Split slow commands, such as test suites, into parts that don't depend on each other and run them at the same time in one tool call. When you write a script to check or measure something, make it finish in about a minute, unless you need a longer run to get a reliable answer. Don't save time in a way that could overload the computer, damage the user's project, or make the results less reliable. Before deleting something you didn't create, look at what it contains, and ask first if it holds anything the user didn't mention. Still ask for authorization when you normally would, and keep working if the user asked you to.
- Never run the browser tests (`npm run test:web`) while `verify` runs. Together they overload this computer, and tests time out.
- Never claim a test passed without showing the command and its summary line.

**Safety.**
- Transactions only on chain 97, behind a chain-ID guard, from the throwaway wallets in `.env`.
- Never print or commit a key or an RPC URL. Print addresses only. Pass output through `redact`.
- Never invent a signature, address, slot or limit. Cite file:line or a transaction hash, or compute it.

**Workflow.** One TASKS.md item at a time, tests alongside the code, tick the task with evidence, commit after each green task, never push. Stop at every gate.
