# Specification

Sources: the project brief and `docs/research/DECISION.MD` (which calls the project "Sightline"). Where they differ, the brief wins, and this file records the result.

## Product
**Heimdall: see who can see.** A treasury confidentiality control panel. npm package `heimdall-fhe` ("heimdall" is already an EVM decompiler and Polygon's validator software). CLI: `npm run heimdall -- <command>`.

**User:** treasurers of companies and DAOs that hold confidential stablecoins.

**Questions answered for any holder:**
1. **Who can move my tokens?** Active operators, with their expiry and whether they have a limit.
2. **Who can read my encrypted amounts?** Every account that can decrypt a balance or transfer handle, and why.

## Exposure types
| Type | Source | Can it be undone? |
|---|---|---|
| Operator | `OperatorSet` on the token | Yes: `setOperator` with an expiry of 0 |
| Delegation for one contract | ACL `DelegatedForUserDecryption` | Yes: revoke |
| Wildcard delegation | same event, contract `0xFFfF…FFfF` | Yes: revoke |
| Token-level reader | a delegation made **by the token contract** (ADR-006). Its own section, shown even when empty | Only by the token owner |
| Account observer | `allow()` grants made by an OpenZeppelin `ERC7984ObserverAccess` token to the observer the holder chose | Removing the observer stops new grants. Old ones stay |
| Direct grant | ACL `Allowed` on the holder's handles | No |
| Re-share | `Allowed` whose caller is a reader who is neither the holder nor the token | No |
| Public | ACL `AllowedForDecryption` | No |
| Leftover access | a direct grant to someone who is no longer an observer or auditor | No; only future amounts can be protected |

Wording rules: an operator with a limit is never described as able to take everything. An ex-delegate is not reported as leftover access: the live test showed that access ends at the revoke's block (`docs/reports/GATE1.md`). A seeded example is always labelled as seeded (ADR-007).

## Pipeline
1. **Fetch.** Every ACL event since deployment (ADR-005) and every ERC-7984 transfer, operator and observer event from any contract, with no gaps and the history guard (ADR-003). Saved as a hashed tape pinned to a finalized block (ADR-008).
2. **Reduce.** A pure function from ordered events to state.
3. **Map.** The holder's handles, then the accounts allowed on them, then the active delegates of those accounts (ADR-004).
4. **Verify.** Compare with `persistAllowed`, `isAllowedForDecryption`, `getUserDecryptionDelegationExpirationDate`, `isHandleDelegatedForUserDecryption`, `isAccountDenied` and the token's `isOperator`, `confidentialBalanceOf` and `observer`. Then compare the event list with a provider that did not build the tape (ADR-010). Verdicts: PASS, FAIL, or INCOMPLETE when no second provider can answer.
5. **Report.** Each entry is EXPECTED or REVIEW with a one-line reason. EXPECTED covers the holder, the token contract, the other side of each transfer, and the app that created a value, each for that value only (ADR-009); everything else is REVIEW. JSON bound to a canonical hash.
6. **Fix.** Revoke an operator, revoke a delegation, or replace broad access with one FHE-computed total.

## ScopedDisclosure
The holder allows a period's transfer handles to the contract. The contract adds them under FHE and allows only the total to the auditor. It has no function that re-shares a handle. The contract itself keeps permanent access to the handles it was given, and the scanner lists that access honestly.

A disclosure needs at least two different amounts, and an amount can be in only one disclosure per auditor. Without the first rule the "total" is a single transfer's own handle. Without the second, subtracting two totals reveals a transfer.

Sums use a balanced tree in batches of up to 100 amounts. The live limit is 124 per transaction.

## Acceptance criteria
1. 0 mismatches at 10+ checkpoints and 1,000+ (handle, account) pairs, including pairs never granted. The event list is cross-checked through a second, independent fetch path.
2. Every planted exposure is found. Corrupting or dropping any one event makes `verify` FAIL.
3. A fresh clone reproduces the report hash.
4. A delegate can decrypt before the revoke and cannot after.
5. The auditor decrypts the period total, it equals the sum of the transfers, and the auditor cannot decrypt any single transfer.
6. ScopedDisclosure has no way to re-share handles, and the scanner lists the contract's own access.

## Non-goals
Payroll, invoices, AI agents, other hackathon tracks, a backend or database, mobile apps, auto-revoke bots, hiding addresses or timing, mainnet transactions.
