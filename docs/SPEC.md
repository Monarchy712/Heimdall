# Specification

Sources: the project brief and `docs/research/DECISION.MD` (which calls the project "Sightline"). Where they differ, the brief wins, and this file records the result.

## Product
**Heimdall: see who can see.** A treasury confidentiality control panel. npm package `heimdall-fhe` ("heimdall" is already an EVM decompiler and Polygon's validator software). CLI: `npm run heimdall -- <command>`.

**User:** treasurers of companies and DAOs that hold confidential stablecoins.

**Questions answered for any holder:**
1. **Who can move my tokens?** Active operators, with their expiry and whether they have a limit.
2. **Who can read my encrypted amounts?** Every account that can decrypt a balance or transfer handle, and why. Values from other apps are counted and worded separately, and so is the current balance.

## Exposure types
| Type | Source | Can it be undone? |
|---|---|---|
| Operator | `OperatorSet` on the token | Yes: `setOperator` with an expiry of 0 |
| Operator or observer on a token the holder never had | the same events | Yes. Shown as "can move any X you receive later" and counted apart (ADR-012) |
| Delegation for one contract | ACL `DelegatedForUserDecryption` | Yes: revoke |
| Wildcard delegation | same event, contract `0xFFfF…FFfF` | Yes: revoke |
| Token-level reader | a delegation made **by the token contract** (ADR-006). Its own section, shown even when empty | Only by the token owner |
| Account observer | `allow()` grants made by an OpenZeppelin `ERC7984ObserverAccess` token to the observer the holder chose | Removing the observer stops new grants. Old ones stay |
| Direct grant | ACL `Allowed` on the holder's handles | No |
| Re-share | `Allowed` whose caller is a reader who is neither the holder nor the token | No |
| Public | ACL `AllowedForDecryption` | No |
| Leftover access | a direct grant to someone who is no longer an observer or auditor | No; only future amounts can be protected |

**Values shared between wallets.** If an app gave a value to another wallet before the holder, Heimdall cannot tell whose it is. These values are not counted for review, but the summary names them, and it never says "only you" when there are any.

**Probable payer.** An account that sent the token to a contract before that contract paid the holder gets its own reason. It stays REVIEW, because anyone can send tokens to a contract.

Wording rules: an operator with a limit is never described as able to take everything. An ex-delegate is not reported as leftover access: the live test showed that access ends at the revoke's block (`docs/reports/GATE1.md`). A seeded example is always labelled as seeded (ADR-007).

## Pipeline
1. **Fetch.** Every ACL event since deployment (ADR-005) and every ERC-7984 transfer, operator and observer event from any contract, with no gaps and the history guard (ADR-003). Saved as a hashed tape pinned to a finalized block (ADR-008).
2. **Reduce.** A pure function from ordered events to state.
3. **Map.** The holder's handles, then the accounts allowed on them, then the active delegates of those accounts (ADR-004).
4. **Verify.** Compare with `persistAllowed`, `isAllowedForDecryption`, `getUserDecryptionDelegationExpirationDate`, `isHandleDelegatedForUserDecryption`, `isAccountDenied` and the token's `isOperator`, `confidentialBalanceOf` and `observer`. Then compare the event list with a provider that did not build the tape (ADR-010). Verdicts: PASS, FAIL, or INCOMPLETE when no second provider can answer.
5. **Report.** Each entry is EXPECTED or REVIEW with a one-line reason. EXPECTED covers the holder, the token contract, the other side of each transfer, and the app that created a value, each for that value only (ADR-009), and the two parties of a disclosure the holder made: the ScopedDisclosure contract and the auditor of its total (ADR-014). The summary always says how many totals were disclosed. Everything else is REVIEW. JSON bound to a canonical hash.
6. **Fix.** Each finding is one of three: you can end this, only someone else can, or it cannot be undone. A fix is an unsigned call that a wallet or a multisig can send. A permission counts as ended only after a provider that supplied no part of the history confirms it. What the account can still read or move by another path comes from a new reading of the chain, made after the fix (ADR-022). No text claims to undo a permanent grant or to protect payments that were already readable.

**What a fix can and cannot do.**
- Ending an operator or a delegation works at once, for everything from that block on.
- It does not make anyone forget. Nobody can see which amounts a delegate has decrypted, so every amount it could read counts as known.
- Ending one permission does not always end access. Every fix lists what the account can still move or read by any other path: another delegation, a wildcard, a permanent grant, or being the other side of a payment.
- Replacing broad access with totals protects new payments only. The order is: end the access, then receive or make new payments, then disclose the new period.

## ScopedDisclosure
A holder shows an auditor the total of some payments, and none of the payments.

**`disclose` does steps 1 to 3 in one transaction,** for up to 100 payments. With the ACL call that lets the contract read the amounts, the holder confirms 2 transactions. Larger sets use the steps, which run the same code.

1. **Open:** auditor, token, direction (in or out), first block, last block, and a label. All of this is public, the label too, so it must not hold anything secret.
2. **Add:** the holder first allows the transfer amounts to the contract, then adds them in batches. The contract keeps a running total that only it can use.
3. **Close:** the total is allowed to the auditor and the holder. Nothing can change afterwards.

**`cancel`:** the holder can cancel a disclosure that is not closed. It can never be reopened or closed, and nobody can ever read its running total, so its amounts can be used again for that auditor.

**It refuses,** because each of these would show or leak a payment:
- anyone but the disclosure's holder, and an amount the holder cannot read;
- an auditor that is the zero address or the holder;
- fewer than 2 amounts, a repeated amount, or an empty handle;
- an amount this holder already used for the same auditor (two totals can be subtracted). The rule is per holder, so the other side of a payment cannot block the holder;
- an amount the auditor can already read, or that is public;
- any total this contract ever made.

**It has no way to re-share:** no function takes a handle and an account, and there is no owner, no upgrade and no delegatecall. The contract keeps permanent access to the amounts it was given, and the scanner lists that. A delegate for this contract can use that access (see "What it cannot do").

`disclosure check <id>` compares a disclosure with the chain's history: every amount must be a real transfer of that holder, on that token, in that direction and block range, and none may be missing. A payment that the auditor can read by itself for good, or that is public, is listed apart: it is not in the total, and it is not missing (ADR-019). The result is COMPLETE, or the list of what is missing or extra. It never claims that the holder has no other wallets.

### What it cannot do
- **The contract keeps permanent access to every amount it was given.** The code has no way to pass it on. But the ACL lets a delegate **for this contract** read what both the contract and the delegating account can read. So an account that the holder made its delegate for this contract can read every payment the holder ever put into a total, and so can such a delegate of the payer, for the payments of that payer. The contract cannot ask the ACL for a list of delegates. `disclosure create` and the page look for them in the history and refuse. The scanner lists the access.
- **Auditors can compare notes.** Two auditors, or one auditor with two addresses, can subtract their totals. Two totals that differ by one payment reveal that payment. The contract knows addresses, not people.
- **An auditor who knows some amounts can subtract them.** If all payments but one are known, or are zero, the total is that payment. **A stranger can cause this:** anybody can send an empty payment, without owning a token, and a token that takes back a refused payment makes one too. "At least 2 amounts" does not help, and no rule in the contract could: a payment of one unit, whose sender tells the auditor, does the same (`test_limit_*` in `test/ScopedDisclosure.t.sol`). Only the holder can read the amounts first, so Heimdall's clients do: they refuse a total with fewer than 2 payments above 0, and warn if one payment is more than 95% of it. They cannot know what the auditor knows. **Whoever calls the contract without Heimdall does not get this check.**
- **Access given later is not blocked.** The contract checks the auditor's access when amounts are added, and its delegations again when the disclosure is closed. It cannot stop the holder from giving the auditor more access afterwards.
- **It sees only the delegations it can name:** from the holder and from the token, each for the named token, this contract or every contract. If the holder or the token delegated for some third contract that also has access, or if some other account with access to an amount delegates to the auditor, the contract does not know. `disclosure check` looks for that in the history and warns.
- **The auditor can share the total,** like any number a person has read.
- **The other side of a payment has its own rules.** The payer and the payee can each put the same payment in a disclosure to the same auditor, who can then compare the two totals.
- **The same number under a new encrypted value is not recognised.** The contract compares encrypted values, not numbers. If another contract adds zero to a total, the result is a new value; `disclosure check` reports it as extra, because it is not a transfer. **But if a total, or a payment, is paid on to somebody, the new payment is a real transfer with the same number.** Two totals, for example of what came in and what went out, can then share a number and be subtracted. Nobody can see this on chain, so nothing refuses it. If the auditor already has a finished total from this holder, the page and `disclosure create` say so before any signature (ADR-019).
- **Two versions of the contract do not know each other's totals.** The page and `disclosure create` look at both.
- **It does not check that the amounts belong to the named token.** `disclosure check` does. A next version could refuse amounts that the token itself has no access to.
- **One encrypted value in two payments cannot be in a total,** because the total would count it once. `create` offers the period after it. A stranger can cause this with two empty payments. The way out is in the threat model ("A stranger who wants to block or fake a total").
- **New tokens are not payments.** A total that holds a mint or a burn is NOT COMPLETE, because in some tokens the holder can make them itself. A customer can also pay by minting, so mints are listed with their transactions.
- **Totals wrap at 2^64.** With 6 decimals that is 18.4 trillion tokens. An OpenZeppelin token cannot hold more than that in total either, but the same tokens can be paid many times.
- **Everything but the amounts is public:** holder, auditor, token, period, label, the number of payments, and which ones.
- **It cannot see past delegations.** If the auditor was the holder's delegate while a payment existed, it may know that payment and can subtract it. The chain keeps no list of ended delegations that a contract can read. `disclosure create` finds these payments in the history and refuses, unless the holder passes `--allow-known-payments`. The flag lets nothing else through: not a payment that is already in another total, not one that was paid twice, and not one that another contract opened (ADR-022). `disclosure check` warns with the number.
- **Balances can give a payment away.** Someone who can read the balance before and after a payment knows the payment. `create` and `check` treat such payments as known.
- **An unfinished disclosure blocks its amounts** for that auditor until it is finished with `--resume` or cancelled.

## Web app
A static page for a treasurer. It uses `cli/core` for every result and has no second copy of any rule. BNB Chain testnet only.

| Screen | What it does |
|---|---|
| Start | paste an address, connect a wallet, open the demo treasury, or practise |
| Overview | first what can be ended now, then who can move tokens, who can read new payments, and who keeps past amounts for good |
| Permission | what this account can do, why, the proving transaction, what helps, and one button to end it |
| Payments | who paid whom and when, with "encrypted" in place of each amount; "Read amount" for the connected wallet, as the holder or as a delegate |
| Disclose a total | auditor, token, days, public label; refuses the cases below that Heimdall can see, says so if the auditor already has a total, and offers the period since the auditor's access ended |
| A disclosed total | for the auditor, from a link: COMPLETE or what is missing, then "Read total" |
| Practice | the visitor gives one harmless permission, finds it and ends it |
| About this data | where the data comes from, what was checked and what was not, and what stays encrypted |

**What it promises and what it does not**
- It never shows PASS. It asks a second provider about each finding on screen, and says that it cannot tell whether an event is missing.
- "Up to block X" is the block up to which every event was read. The holder's own newer transaction is named next to it.
- A permission counts as ended only after an independent provider says so. Otherwise it says NOT CONFIRMED.
- If amounts may have been read before the saved history ends, it says so and never says "only you".
- A refusal names who refused: the SDK's check of the access list, or Zama's relayer. A busy or broken service is never called a refusal.
- Decrypted amounts exist only in the open tab. They are never stored, put in a link, or written to the console.
- A link to a total holds public data only, and only our own disclosure contracts are accepted, by address.
- An answer of a provider may hold only what was asked for: those blocks, contracts and topics, and no block from the future. Otherwise that provider is not used (ADR-023).
- The time of a block, Zama's token list, and the decimals of a new token count only if two providers say the same (ADR-023).
- Inside a frame of another site, the page shows only a link to itself.
- **COMPLETE needs two providers.** The data job confirms the history with a second provider. For the time after it, a second provider must name the same transfers of that holder and token. If none does, the page says up to which block the payments are confirmed, and not COMPLETE. A matching balance proves only that the newest payment is known (P6-A2).
- **A token outside Zama's list is part of the verdict,** with its address, and never green. The same if the list could not be read. Our own demo tokens are not in the list and are treated the same (P6-A3).
- Every screen of the demo treasury starts with a line that says so (P6-A5).
- The host and the RPC providers can see which address is looked up, and Zama's relayer sees who asks for which encrypted value. The page says so.

## Acceptance criteria
1. 0 mismatches at 10+ checkpoints and 1,000+ distinct (handle, account) pairs, including pairs never granted, with at least 1 checkpoint answered by a provider that did not build the tape. The event list is cross-checked through a second, independent fetch path.
2. Every planted exposure is found. Dropping, altering, duplicating or reordering any one event that concerns this holder makes `verify` FAIL. Events of a contract whose tokens the holder never held do not count (ADR-012).
3. A fresh clone reproduces the report hash.
4. A delegate can decrypt before the revoke and cannot after.
5. The auditor decrypts the period total, it equals the sum of the transfers, and the auditor cannot decrypt any single transfer.
6. ScopedDisclosure has no way to re-share handles, and the scanner lists the contract's own access.

### Evidence, 23 Dec 2026, history up to block 150,032,891

| | Result | Where |
|---|---|---|
| 1 | **Met.** 8 of 8 holders PASS with 0 mismatches: 13 checkpoints and 1,550 to 835,486 pairs each. Five holders had all 13 checkpoints answered independently. For the other three it was 5, 2 and 2, because the free providers had run out of requests. A second provider returned the same 207,525 access events (207,945 in the last run) | `reports/verify-*.json` |
| 2 | **Met.** 11 of 11 planted problems on each of three treasuries, 0 unexplained. All four changes on seven kinds of event fail offline, and 8 of 8 live runs fail and name the event | `reports/seed-*.json`, `cli/test/verdict.test.ts`, `reports/tamper-*.json` |
| 3 | **Met.** In a clean clone on another path, 8 of 8 scan reports and the statistics are the same, byte for byte | `docs/reports/GATE6.md` |
| 4 | **Met,** in Chrome and Firefox. After the end, the SDK refused, and so did Zama's relayer when it was asked directly | `reports/p6-live.json` |
| 5 | **Met,** in both browsers: a total of 9 payments, equal to their sum; a single payment refused | `reports/p6-live.json` |
| 6 | **Met for the contract.** A test lists every access it gives, and the bytecode has no `delegatecall`. The scan of RECORDING_1 lists the contract. A delegate that the holder makes for the contract is outside its control, see "What it cannot do" | `test/ScopedDisclosure.t.sol` (`test_everyAllowedEventTheContractCauses`, `test_noDelegatecallInTheBytecode`), `reports/scan-recording_1.json` |

## Non-goals
Payroll, invoices, AI agents, other hackathon tracks, a backend or database, mobile apps, auto-revoke bots, hiding addresses or timing, mainnet transactions.
