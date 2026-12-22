# GATE 2 report

22 Dec 2026, chain 97, pinned block 149,947,527. **Decision: GO.**

Everything below comes from the saved reports in `reports/`. Nobody's keys or amounts were needed: Heimdall only sees who has access, never the amounts.

## Does the rebuild match the chain?

| Holder | Verdict | Blocks | (handle, account) pairs | Never granted | All answers compared | Mismatches | Time |
|---|---|---|---|---|---|---|---|
| `0x45f1445c…` Test holder | **PASS** | 12 | 1,163,814 | 1,155,858 | 1,168,121 | 0 | 117 s |
| `0xf2fa17aa…` Most active wallet | **PASS** | 12 | 730,128 | 712,008 | 748,655 | 0 | 46 s |
| `0x143be82d…` Payer with 182 recipients | **PASS** | 12 | 10,025,832 | 9,954,084 | 10,051,088 | 0 | 446 s |
| `0xdcc2680d…` Holder with delegates | **PASS** | 12 | 26,568 | 25,536 | 27,727 | 0 | 51 s |
| `0xe503ee57…` A contract that holds tokens | **PASS** | 12 | 451,140 | 437,928 | 457,956 | 0 | 37 s |

- The blocks are spread over the holder's own history, from the block before its first event to the pinned block.
- For the test holder, **every one of its 282 handles was compared with every account that has ever appeared in the ACL** (3,391), plus 10 made-up addresses, at the pinned block. At the other 11 blocks, and for the other four holders, the accounts were: everyone who ever had access to any of the holder's handles, 40 unrelated ACL accounts, and 10 made-up addresses.
- The 19 grants that a filtered search misses are among the pairs that match (14 on `0xf68fAdB6…`, 5 on `0x8Ba74fa6…`).
- "All answers" adds public handles, delegation expiries (delegations that never existed included), operators and their limits, current balance handles, observers, the ACL's block list, and whether an address is a contract.

## Is the event list complete?

Fetched again from the provider that did not build the tape, and compared field by field:

| Holder | ACL events | Operator events | Transactions checked by receipt (events in them) | Whole blocks (events in them) | Not checked |
|---|---|---|---|---|---|
| `0x45f1445c…` | 169,380 | 20 | 137 (1,300) | 20 (46) | nothing |
| `0xf2fa17aa…` | 169,380 | 53 | 193 (3,594) | 20 (46) | nothing |
| `0x143be82d…` | 169,380 | 0 | 910 (7,978) | 20 (46) | nothing |
| `0xdcc2680d…` | 169,380 | 3 | 22 (134) | 20 (46) | nothing |
| `0xe503ee57…` | 169,380 | 0 | 134 (2,001) | 20 (46) | nothing |

A third provider also returned the same 10,917 token events for the most recent 1,493,753 blocks (`reports/p2-public-compare.json`).

## Does `verify` notice tampering?

One real event of the test holder was changed in memory, and the full command was run against the live chain:

| Change | Verdict | Mismatches | Names the event | Found by |
|---|---|---|---|---|
| drop | **FAIL** | 3 | yes | access, event list |
| alter | **FAIL** | 3 | yes | access, event list |
| duplicate | **FAIL** | 3 | yes | event list |
| reorder | **FAIL** | 1 | yes | event list |

`npm test` repeats this without an RPC for 150 real events, spread over the test holder's transactions, for each of the four changes.

- **Reordering** two grants does not change who has access, because a grant is never taken back. It still fails, since the list is then not the order the chain recorded. For delegations and operators the order does decide the result: the last one wins.
- **A dropped grant to an account that appears nowhere else** is invisible to the comparison of states, because nobody knows to ask about that account. Only the second event list finds it. That is why `verify` never says PASS without one.

## Can someone else reproduce it?

A fresh clone, without `.env` and without an RPC, gives the same hash for all five reports:

| Holder | Report hash |
|---|---|
| `0x45f1445c…` | `0xb40dd705b938c2bd27b824bd1ed2df6b3373ae91b744a8064ab58e45924f3284` |
| `0xf2fa17aa…` | `0x0f586ba2f8ab57e464754ef86478d5e1ce780e9f73c3c871a1968f2d1150afc7` |
| `0x143be82d…` | `0xbaac94f2f2e755ab027ef3b92918ecc53d96829594f2e14f75759d7e2cb0119b` |
| `0xdcc2680d…` | `0x3ca84f66e33d8ecfe4117556b7dbcf69031af4ebe3e23890e697008f01b98c87` |
| `0xe503ee57…` | `0x7aaebcb1881cfe54bb439036070be217e7195bf1b04929cb91b132db6a7a58c1` |

Tape: 184,378 events, 5.1 MB, sha256 `be24977ea7cae30f951748fc3d1e2297fbbd3e1efea35c0029de8a03e2e19060`. Loading and scanning takes about 2 seconds.

## What the five holders look like

- **`0x45f1445c…`, the test holder.** Nobody can move its tokens: 10 old approvals have expired. Three accounts need a look. Two contracts gave themselves lasting access to values that passed through them (14 and 5), and one wallet, `0xDcd731ee…`, can read 7 of its amounts and 2 app values, because apps shared them. 20 amounts are public because they were unwrapped.
- **`0xf2fa17aa…`, the most active wallet: 20 tokens, 180 transfers.** 10 contracts can move its tokens, through 38 approvals on 16 tokens. None of them has a limit and 26 never expire. 16 accounts can read something. Five contracts can do both, and one of those, `0xe5eaFda6…`, can read its current cUSDT.AAA balance.
- **`0x143be82d…`, a payer with 182 recipients.** Nobody else can move its tokens or read its transfers, apart from each recipient. But 183 contracts each shared their values with one and the same wallet, `0x7128eE2e…`.
- **`0xdcc2680d…`, a holder that uses delegation.** One contract can move any amount of its cUSDCMock until **2057**. Two wallets can decrypt all 19 amounts and 19 balances until 20 January 2027. This holder can end all three itself.
- **`0xe503ee57…`, a contract that holds tokens.** Across its 98 transfers it gave 11 other accounts lasting access to a few amounts each, 19 grants in total. That cannot be undone.

**Most surprising:** the payer `0x143be82d…` looks clean at first sight: no operators, no delegates, no odd readers on its transfers. Yet one outside wallet can read 907 values that it shares with 183 separate contracts. Apart from contracts, those two are the only accounts that can read them. No single contract shows this pattern. It only appears when the whole history is put together. It may well be intended, for example for a partner or an accountant. Heimdall cannot know that, so it asks the holder to look.

These are testnet accounts, so read them as examples of patterns, not as real treasuries at risk.

## Limits and deviations

- **Old state comes from one provider.** `RPC_BSC_TESTNET` keeps state for only about 10,000 blocks, so the older checkpoints were answered by the provider that also built the tape (ADR-010). Its event list is checked independently; its old state is not. An archive endpoint from another provider would close this.
- **`RPC_BSC_TESTNET` has bad spells**, in which it says that real transactions do not exist. `verify` waits and asks again, and answers INCOMPLETE if that does not help.
- **One extra EXPECTED role**, "the app itself", for the contract that created a value (ADR-009).
- **Found while building:** a delegation is already over in the second it expires, while an operator still works in that second. The code treated both alike until the chain showed the difference.
- **Not covered:** an account that can read an amount can compute a new value from it and share that. Heimdall follows handles, not computations.

## Next: P3

The tasks are in `docs/PLAN.md`. Two rules are new, both found while preparing it: a disclosure needs at least two different amounts, because the "total" of one amount is that transfer's own handle, and an amount can be in only one disclosure per auditor, because subtracting two totals reveals a transfer.
