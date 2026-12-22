# GATE 3 report

> **Corrected on 23 Dec 2026.** Some statements below were wrong or are out of date. See "Corrections" at the end.

> **Note, 22 Dec 2026 (P4):** the disclosures in this report are on version 1 of the contract. Check them with `npm run heimdall -- disclosure check <id> --contract 0x9a602c8e7cd7ed9357b2e23d0704bd3d6ebeda1e`. The numbers and hashes below are from the day of the report.

22 Dec 2026, chain 97, tape up to block 149,964,007. **Decision: GO.**

| GO condition | Result |
|---|---|
| The airdrop attack (A1) is shown as REVIEW, offline and live | **Yes.** `cli/test/exposure.test.ts`, and planted on SHOWCASE |
| The auditor's total equals the sum; every single payment and running total is refused | **Yes.** 6,615.75 = 6,615.75; 11 of 11 other requests refused by the SDK and by the relayer |
| Every refusal rule in B2 has a passing test | **Yes.** Taking out any one rule makes a test fail (18 of 18) |
| `disclosure check` says COMPLETE for the real one and catches a payment left out | **Yes,** both live |
| `scan` finds every planted exposure | **Yes.** 11 of 11 on each of three treasuries, 0 unexplained. The operator limit is live, no fixture needed |
| `verify` passes with 0 mismatches and at least 1 independent checkpoint | **Yes,** on SHOWCASE and RECORDING_1, every checkpoint independent |
| A fresh clone reproduces the new scan hashes | **Yes.** No `.env`, no RPC: 8 of 8 scan reports and the stats are byte-identical, and `npm test` passes there |

## Part A: corrections to P2

| | What was wrong | Fix | Test | Real wallets |
|---|---|---|---|---|
| A1 | Any contract that ever sent the holder a token was "expected" on all of the holder's values. One fake transfer could hide a spy | A token is expected on its own values only. Another token that can read a value is REVIEW, with a calm reason | the attack in `exposure.test.ts`, failed before the fix | 49 of 1,380 changed; 5 of them had looked clean |
| A2 | The 20 sampled blocks were compared with the provider that built the tape. 1 of 12 checkpoints was independent, and only for about an hour | Sampled blocks come from another provider. `verify` adds a recent block. Two keyless public endpoints (Sentio, thirdweb) answer for old blocks. No independent checkpoint means INCOMPLETE (ADR-012) | `verdict.test.ts`, `sources.test.ts` | 5 of 5 holders PASS; 12 or 13 of 13 checkpoints independent |
| A3 | "3 can read your amounts" about accounts that read only values made by apps | Transfers and balances, the current balance, and app values are counted apart | `exposure.test.ts` | `0x143b…` now says "only values that apps made for you, none of your transfers or balances" |
| A4 | Tamper tests changed one kind of event and did not test the verdict | The full verdict, offline, for 7 kinds of event and 4 changes each; `--event` for live runs | `verdict.test.ts` | One limit, documented: an operator or transfer event of a contract whose tokens the holder never held (ADR-012) |
| A5 | The headline number counted the same pairs again at every block | Different pairs, granted and never granted; repeats on their own | `verdict.test.ts` | `0x143b…`: 835,486 different pairs, not 10 million |
| A6 | | `heimdall stats` | `stats.test.ts` | below |
| A7 | | LICENSE, and "Corrections" in `docs/reports/GATE2.md` with old and new hashes at the old block | | all 5 scan hashes changed, from the code only |

## How ScopedDisclosure works

A holder wants an auditor to know what came in during a quarter, but not each payment.

1. The holder **opens** a disclosure: which auditor, which token, in or out, which blocks, and a public label.
2. The holder **adds** the encrypted amounts, up to 100 per transaction. The contract adds them up without seeing them.
3. The holder **closes** it. Now the auditor can decrypt one number, the total. Nothing can change any more.

`disclosure check` then looks at the chain's history. It tells the auditor whether the total holds every payment of the period and nothing else.

| It refuses | Because otherwise |
|---|---|
| anyone but the disclosure's holder | a stranger could add to it or close it |
| an amount the holder cannot read | anyone could total other people's payments |
| an auditor that is nobody, or the holder | the disclosure would show nothing to anyone new |
| fewer than 2 amounts | the "total" would be that payment |
| the same amount twice, or an empty one | the auditor could halve the total; the count would lie |
| an amount already used for this auditor | subtracting two totals gives a single payment |
| an amount the auditor can read, directly or as a delegate, or that is public | the auditor subtracts it and learns more about the rest |
| any total this contract ever made | old total plus one new payment, minus the old total, is that payment |

The last-block rule: the period must be over when the disclosure is opened, so that it can be complete.

**It cannot re-share.** No function takes an amount and an account. There is no owner, no upgrade and no delegatecall. A test lists every access the contract ever grants: the running total to itself, the final total to the holder and the auditor.

## The live run (B7)

Contract `0x9a602c8e7cd7ed9357b2e23d0704bd3d6ebeda1e`. Holder `0xE7784a26B887CF58c523b836C67d5330110bD40b`, auditor `0xEd5651EA8cD34e65CC74f8757C61176766E2a14e`, both new wallets.

| Step | Transaction | Gas |
|---|---|---|
| Payment 1, 1,250.00 cUSDCMock | `0xd2da29f260f38a67e53c7958d7d12794072193f5b20d7fd0a980198b5aa49c53` | 586,662 |
| Payment 2, 980.00 cUSDCMock | `0xde956a88a1674854f636433671aaf8464bbca2b47114bdd487d676e1be58fb91` | 561,276 |
| Payment 3, 2,475.50 cUSDCMock | `0x9fd3cfa5af7532a41e8ad9adfc32fee824791438f5a4f839122bd4e1ebb31258` | 561,276 |
| Payment 4, 310.25 cUSDCMock | `0x516d9b7f2ca0fe0cabf1fdb89cb372e3d16ef01b52905314e18a085d68422460` | 561,276 |
| Payment 5, 1,600.00 cUSDCMock | `0x56a731dea226b9dfa1531d215bbc77cac148639a32b13b5093175d6873667594` | 561,276 |
| Holder allows 3 amounts to the contract | `0xc596a7ddf02860975496c479a4dd6d18afe76a69c831c48253000afedc606645` | 124,481 |
| Holder allows 2 amounts to the contract | `0x2fb32a6db565ca36c8ce26d9048baa68ee4b871069cdb11ff4ce0d388d5dec5f` | 93,364 |
| Open disclosure 3 | `0x16205fe350327c7ef73fdedc7c7f8ee48c67db5c3670ef374c247982e5082e0a` | 98,342 |
| Batch 1: 3 amounts | `0x4fa1596ea4c4db8daf3437151253b62f754f04aef6976fd3cf2b154a5909ecc8` | 341,166 |
| Batch 2: 2 amounts | `0x981674b56b334f5d20a325e1c58b11a0dee1af2065e935e6d9bc0e15d4a2f6ff` | 253,607 |
| Close | `0x534471cb8481bfb06dba31a43e6b60b2b28a12c9c8d329bd8d83d3cd96e361b3` | 158,392 |
| **Reverted** (`AmountIsATotal`): old total plus one payment, for the same auditor | `0x69336317c25f861a5a8b691c27709efb3217468c42da540f0aaec8f8bc8a502d` | |
| **Reverted** (`AmountUsedBefore`): a payment that is already in a total for this auditor | `0x8aa102caaf10f3006d65f6255e44ad6d938e630ed4de3524bffddfcb4272f540` | |
| **Reverted** (`AmountIsATotal`): old total plus one payment, for another auditor | `0xb216b974ccd2dc8e35cab0d89f1a381257d767f7f0d49977df9a7980be9cfe90` | |

- The auditor read **6,615.75**, the exact sum of the 5 payments. The holder reads the same. An outsider is refused.
- The auditor was refused on all 5 payments, each tried through the token and through the disclosure contract, and on the running total after batch 1. Each was asked twice: through Zama's SDK, and by sending a signed request straight to the relayer. As a control, the same kind of request for the total worked.
- `disclosure check 3`: **COMPLETE**. A second disclosure with payment 3 left out: **NOT COMPLETE, 1 payment missing**, and it names the payment.

**Batch size: 100.** The network takes 123 amounts in one transaction (7,831,769 gas). 124 fail with `HCUTransactionLimitExceeded`, the limit on encrypted work, not on gas. A batch of 100 costs 6,396,554 gas. Allowing 100 amounts costs another 3,143,369. Local and live limits are the same.

## What stays encrypted, and who can decrypt it

| Value | Encrypted? | Who can decrypt it | For how long |
|---|---|---|---|
| A payment's amount | Yes | payer and payee | for ever |
| | | an account that payer or payee gave access to, and anyone that account passes it on to | for ever, cannot be undone |
| | | a delegate of payer or payee | until it expires or is revoked |
| | | a reader set by the token | until the token's owner ends it |
| A balance, old or current | Yes | the holder, its observers and delegates, a reader set by the token | as above; an ex-observer keeps the old ones |
| An operator's limit | Yes | the holder and that operator | for ever |
| The total of a disclosure | Yes | the holder and the auditor | for ever |
| The running total | Yes | nobody. The contract can compute with it and has no way to show it | |
| The amounts in a disclosure | Yes | as before. The contract has lasting access and no way to use it for anyone | for ever |
| An amount that was unwrapped or made public | **No** | everyone | for ever |
| Addresses, times, tokens, operators, delegates, the number of payments, labels | **No, never** | everyone | for ever |

## Seeded demo treasuries

These are our own wallets with exposures we planted. They are labelled "seeded demo" in every report.

- **SHOWCASE** `0xb00C0F7a9CeeF24c0BaCE8F1c13b472daB59aCe9`: stays exposed. Nothing planted as active ends before 31 December 2027.
- **RECORDING_1** `0xcA7fAac5727a6c5D92ED7cd40D4c7d3B469eFDd1` and **RECORDING_2** `0x9F0620fEd21e57060FA2C3a7a41E5D8bBb6153B0`: for the live revoke. Each has 6 payments that nobody has decrypted. `seed make recording` made each one in about 90 seconds.

Planted and found on SHOWCASE:

| Planted | Account | What `scan` says |
|---|---|---|
| Operator without expiry | `0xa8ab3506caa0cffda1de41f8cf6b35d3705f950e` | Can move any amount of your cUSDCMock, with no expiry. |
| Operator with a limit | `0x7d559ddde348321def33318e691593afc0370537` | Can move up to an encrypted limit of your demoGBP until 2027-12-31 23:59 UTC. |
| Delegate for one contract | `0x7d399dd3e02202d8d5d9e0db9875435f23414932` | You let it decrypt everything you can read on cUSDCMock, until 2027-12-31 23:59 UTC: 7 amounts and 7 balances so far. |
| Wildcard delegate | `0x97982917404438d0eb7dee84dd9ddd556f5204ed` | You let it decrypt everything you can read on every contract, with no expiry: 12 amounts, 12 balances and 1 app value so far. |
| Token-level reader | `0x18dee32ff362be3355ed2b50a786cee8c4676739` | The token contract demoEUR lets it read every holder's amounts, with no expiry. Only the token's owner can end this. |
| Ex-observer | `0xc0cfffa8c2ce805a1b47df333a39ffa5391d46cd` | It was your observer on demoEUR until block 149962947, and still reads 2 amounts and 2 balances from that time. |
| Direct grant to an auditor | `0x13186472c9afe69f6f2397e391fbb60a1a2839ab` | You gave it permanent access to 1 amount. This cannot be undone. |
| Re-share by the auditor | `0x82a18bbb6bf1a24607b3943d61a31fae4b6d0c35` | 0x13186472C9AFE69f6f2397E391fbb60A1A2839ab shared 1 amount with it. |
| App that gave itself access | `0xb89efdce7852a0ebddcd2421dc7c1d96a99353ee` | It gave itself permanent access to 1 amount, using the temporary access it had during a transaction. |
| Airdrop attack (A1) | `0x1f5ee0ab9a936dde81d6db282b69d1ce4f0cd6db` | It is the contract of another token you have used or received (demoDROP), and it can read 1 amount. That is normal if you used the two together. If you do not know this token, look closer. |
| Public amount | `0xb00c0f7a9ceef24c0bace8f1c13b472dab59ace9` | You made it public. |

- Found: 11 of 11. Unexplained: 0. The two app approvals that ended and the one delegation that we ended are counted, not flagged.
- **The planted readers were tested live** (`reports/p3-seed-readers.json`): 14 of 14 checks as expected. Each reader reads what it should, and is refused on what it should not see.
- **Something we learned:** Zama's SDK refuses the obvious request of a token-level reader, so at first it looks as if such a reader can read nothing. It can: the request works when it names the holder's address as the contract. The ACL's own answer is the right one to report.

## `verify` and tamper runs

| Treasury | Verdict | Mismatches | Independent checkpoints | Different pairs | Granted | Never granted | ACL events compared | Time |
|---|---|---|---|---|---|---|---|---|
| SHOWCASE | **PASS** | 0 | 12 of 12 | 1,550 | 70 | 1,480 | 177,607 | 57 s |
| RECORDING_1 | **PASS** | 0 | 12 of 12 | 1,922 | 85 | 1,837 | 177,607 | 8 s |

One event dropped in memory, then the full live check on SHOWCASE:

| Dropped | Verdict | Mismatches | Names the event | Found by |
|---|---|---|---|---|
| delegate | **FAIL** | 1 | yes | event list |
| revoke | **FAIL** | 9 | yes | delegated-handle, delegation, event list |
| operator | **FAIL** | 1 | yes | event list |
| public | **FAIL** | 6 | yes | event list, public |

For the delegation and the operator, only the second event list shows the gap. The dropped events were the wildcard delegate and the payout app's three-minute approval. The comparison of states asks the chain about every delegate and operator that the events name, plus ten other accounts. Once the only event that names an account is gone, nobody asks about it. This is why `verify` never says PASS without a second event list.

## Scan hashes at block 149,964,007

| Holder | Report hash |
|---|---|
| SHOWCASE | `0x9d7249ec7490e1f1461078ce6b728e6e2858cdbfee2f70ebc51ee686334b69f2` |
| RECORDING_1 | `0x36cd271f3d95339c40f6a2ac26951db64f8c22f5597b0dc750857488ffbf307f` |
| RECORDING_2 | `0x79e73ef4119235a7b04cfc174ddcbc411e2f8fbd37b78c2644cb344acd555282` |
| `0x45f1445c…` | `0xa58cd700a34f4cfc1e1a1bafd87f6d0b248c39ca775b4d0d0809a44ae64fe1f0` |
| `0xf2fa17aa…` | `0x70942ab70a433fc344644191033473f069e4802355ed5fda18f9d24c6997d46f` |
| `0x143be82d…` | `0xbd639f468f7aff67a37f7fd04ec53411771df75ec159b4e7ac11a8de2c8adba9` |
| `0xdcc2680d…` | `0x0838b7725999d10777361a00f6778469144c3afb0bf8af279168bb1c2f07ef41` |
| `0xe503ee57…` | `0x0f2f020b66c9a5630dc2714a2adbedb6fd89963377ebd2d77aeb482ad3642be2` |

Tape: 193,102 events, sha256 `16d1d9db0b7963b00eb1c6a24ca570f3a84798b197bf18eb9a6524e00ed9c474`. At the old block, the final code gives the same five hashes as the "Corrections" section of GATE2.md.

## `heimdall stats`

**Testnet data, not real money.** 1,414 wallets hold confidential tokens. 7 wallets of our own and 733 contracts are left out.

| Wallets with | Number | Share |
|---|---|---|
| an active operator | 376 | 26.6% |
| an operator with no expiry | 114 | 8.1% |
| an active delegate | 10 | 0.7% |
| an account to review that reads a transfer or balance | 532 | 37.6% |
| an account to review that reads the current balance | 44 | 3.1% |

Report hash `0x5290578f1b63cd7fc0634f3aa7f7bf1cc3b88be9566a35140e5cd8720328fdb9`.

## Tests

```
$ npm run lint
> tsc --noEmit
(exit 0)

$ npm test
Test Files  17 passed (17)
Tests  126 passed (126)

$ forge test
Ran 8 test suites in 6.41s (15.59s CPU time): 47 tests passed, 0 failed, 0 skipped (47 total tests)

In the fresh clone, without Foundry's build output:
$ npm test
Test Files  17 passed (17)
Tests  122 passed | 4 skipped (126)
```

## Deviations from the prompt

- **SHOWCASE holds one ended delegation.** "Never revoked" and "a tamper test on a revoke" cannot both hold without one. It was planted and ended while seeding, and is not one of the 11 exposures.
- **The command is `seed make showcase` or `seed make recording`,** and `seed check` compares planted with found.
- **"One contract" from OpenZeppelin is five files,** because `ERC7984.sol` imports four others. They are unchanged, with their hashes. It built on the first attempt.
- **Extra fixes found on the way:** an operator that reads its own encrypted limit is now EXPECTED (no real wallet has one). If two providers build parts of the tape, neither counts as independent. Commands that use Zama's SDK now exit when they are done.

## Known limits

- What a disclosure cannot do is listed in `docs/SPEC.md`, "What it cannot do". The main one: auditors can compare totals, and two totals that differ by one payment reveal it.
- `verify` needs about 1,000 log calls the first time it sees a new set of tokens, and the free second RPC limits them. SHOWCASE took 57 seconds with half of them already saved. Two runs at the same time can end as INCOMPLETE; running again continues where it stopped.
- **The state comparison cannot find a delegate or operator that no event names.** The second event list does that, and PASS requires it.
- For the 5 real holders, `verify` ran at the old block (GATE2.md). At the new block they were scanned, not verified again.

## Not proven

- **That Sentio and thirdweb never forward a call to the tape's builder.** They are other companies and answer much faster, but they do not say which nodes they run.
- **That Zama's key servers refuse on their own.** We tested the SDK and the relayer. Both refused, so we never saw the key servers' own check.
- **That no other contract can leak a payment.** An account that can read an amount can always compute something new from it. Heimdall follows values, not computations.
- **That SHOWCASE stays as it is.** Its key is in `.env` on this computer. Zama can also pause or upgrade the ACL.

## Next: P4, fix flows

The full table is in `docs/PLAN.md`.

1. `fix plan <address>`: each finding becomes "you can end this" with the exact call, "only someone else can", or "cannot be undone".
2. Guards before sending: chain 97, the signer is the holder, the finding is still true, never SHOWCASE.
3. `fix apply`: send, then ask a provider that did not build the tape whether the access is really gone. Only then say "fixed".
4. Live on a RECORDING treasury: a delegate reads one unread payment, the holder revokes, the delegate fails on another unread payment. The same for the wildcard delegate and both operators.
5. Replace broad access with a disclosure, and check it.
6. Scan and verify again: the ended access is gone, everything else is unchanged.

## Corrections (23 Dec 2026, P6)

The report above is unchanged. The audit of phase 6 showed that these statements in it were wrong or too strong. The rules that hold now are in ADR-019 and `docs/SPEC.md`.

1. **"The contract has lasting access and no way to use it for anyone."** The contract has no such function, but the access list has: a delegate that the holder makes **for the disclosure contract** can read every payment in every total. So can such a delegate of the payer, for the payer's payments. Heimdall now looks for these delegates and refuses. The contract cannot.
2. **"Fewer than 2 amounts: the total would be that payment."** Two amounts are not enough either. Anybody can send an empty payment, and then the total of "2 payments" is the other one. Heimdall now reads the amounts with the holder's wallet before it makes a total.
3. **"An amount already used for this auditor" is refused.** The contract compares encrypted values, not numbers. If a payment is paid on, the new payment has the same number and is accepted.
4. **"`disclosure check` tells the auditor whether the total holds every payment."** At that time one provider was enough for COMPLETE, so a provider that left out a payment could cause a false COMPLETE. Since phase 6, COMPLETE needs two providers (ADR-018). Both disclosures named above were checked again and give the same result.
5. **The statistics** (532 of 1,414 wallets, 37.6%) must not be quoted alone: most of these accounts are likely payers. See GATE4.md. The newest numbers are in `reports/stats.json`.
