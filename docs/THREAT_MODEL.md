# Threat model

What Heimdall protects, what it cannot protect, who has to be trusted, and what would have to change for mainnet.

**`ScopedDisclosure` has had no outside audit. Neither has any other part of Heimdall.** In phase 6, six AI agents that had not written the code looked for problems and wrote failing tests. That found real errors, all listed in `docs/reports/GATE6.md`. It does not replace an audit by people who do this for a living. Everything here runs on BNB Chain testnet only. Do not use the contract with real money.

## What is worth protecting

| | Who must not get it |
|---|---|
| The amount of one payment, or a balance | everybody whom the holder did not choose |
| The right to move tokens | everybody whom the holder did not choose |
| A true answer to "who can see?" | nobody may be able to make Heimdall say less than what is there |
| The treasurer's signature | nobody may get one for a call that the treasurer did not mean |

## Who has to be trusted

| Who | With what | What Heimdall does about it |
|---|---|---|
| **Zama's network** (the access list, the coprocessor, the key servers, the relayer) | everything. The operators of the key servers can decrypt together, and the owner of the access list can pause or replace its code | nothing. This is the ground on which ERC-7984 stands |
| **The token's contract and its owner** | the owner can add a reader of every holder's amounts, or replace the code if the token allows it | lists readers that the token set, in their own section |
| **BNB Chain** | the order and finality of blocks | reads finalized blocks for the saved history |
| **The holder's own wallet and computer** | the key. Whoever has it can read and move everything | never asks for a key. Signs through the wallet |
| **Two of the RPC providers, not to lie together** | the page needs two of them to agree before it says COMPLETE | see "A provider that lies" |
| **GitHub and the owner of the repository** | the code of the page and the saved history. Whoever controls them can publish any page | the history can be rebuilt and compared: `verify` and `tape confirm` run on your own computer |

On testnet, the access list and cUSDCMock have the same owner, the contract `0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17`. Both sit behind a proxy, so their code can be replaced, and both can be paused (read from the chain on 23 Dec 2026, block 150,033,549).

## What Heimdall protects, and from whom

**An attacker who wants to stay hidden from the report.** Every event of the whole access list is read, not only those of known callers. An unknown event is an error. A second provider must return the same list before `verify` says PASS. Known tricks have tests: a fake token, a false transfer event, a value opened by two contracts in one block, two tokens with one name, addresses with extra bits (`cli/test/audit-scanner.test.ts`).

**An attacker who wants to make a normal account look bad.** Anybody can send events that name anybody. An account appears for review only if it really has access, or if several contracts tell different stories about one payment. The report gives the reason and the transaction, not a judgement.

**A provider that lies.** One provider cannot produce PASS, COMPLETE, or "ended". Two others, or one that did not supply the events, must agree. A provider's answer may hold only what was asked for. One that answers from the past, from the future, or with somebody else's events is not used.

**An auditor who wants a single payment.** The contract refuses: fewer than 2 amounts, a repeated amount, an amount that was used for the same auditor, one that the auditor can already read, and any earlier total. The page and `disclosure create` refuse more, because they can see the history and the holder can read the amounts: a total with only one payment above 0, payments that a former delegate may know, and payments that two known balances give away. **Not covered:** the same money in two totals, for example received and then paid on. The new payment is a new encrypted value, so nobody can see that the number is the same. The auditor can compare the two totals and may learn a single payment. Heimdall says this before a second total, and cannot check it (ADR-019). The other side of a payment can also give the same auditor a total. If both totals share payments, the page and `disclosure check` warn, but nobody can prevent it.

**A stranger who wants to block or fake a total.** Amounts are marked per holder, so the other side cannot block them. A payment that the auditor can read, or that is public, is left out and listed. **But a stranger can block a period:** two contracts can send the same encrypted 0 twice, or a payer can make the auditor its own delegate. Heimdall then refuses the total and offers the time after that payment. To keep the period, the holder can open the worthless payment to the auditor with `ACL.allow(amount, auditor)`. It is then left out and listed. Do this only for a payment that you have read yourself, because it cannot be undone. A token outside Zama's list is named in the verdict, and the verdict is never green.

**A page or link that wants a signature.** Before a fix, the page checks the network, the account and the permission again. The call can be copied and compared. The page sends only calls built by `cli/core/fix.ts` and `cli/core/total.ts`, on chain 97 only. A link can choose an address or a total, and nothing else. Only our own disclosure contracts are accepted, by address.

**A bad run of the data job.** It refuses to publish if a hash is wrong, if an event is missing or added, or if providers disagree. The old site then stays. It uses no key and no secret, and pull requests cannot publish.

## What Heimdall cannot protect

1. **It cannot make anyone forget.** Whoever has read an amount knows it. Decrypting leaves no public trace, so nobody can say who has read what.
2. **It cannot undo a permanent grant.** `allow()` on a value has no undo. Only future amounts can be protected.
3. **It cannot hide who, when and how often.** Addresses, times, tokens, permissions, labels and the number of payments are public.
4. **It cannot know what an auditor knows.** An auditor who knows all payments but one learns the last one from the total. Two auditors can compare totals. One person can use two addresses.
5. **It cannot see two encrypted values with the same number.** If a payment or a total is paid on, the new payment has the same number, and two totals can be subtracted.
6. **The disclosure contract keeps access to every amount it was given.** It has no function that passes it on. But a delegate that the holder makes **for that contract** can read all of them. Heimdall warns about such a delegate. It cannot stop the holder, or a payer, from making one later.
7. **Whoever calls the contract without Heimdall** has only the contract's own rules.
8. **It sees who may read, not what a contract computes.** A contract with access to an amount can make a new value from it and give that to somebody. Heimdall lists the contract, not the new value's origin.
9. **An address can be flooded.** About 15,000 cheap events make one address too large for the page. The command line still reads it.
10. **Two providers that lie together** can deceive the page for the time since the last run of the data job. If they are the ones that collect and confirm in that run, a wrong event can also get into the saved history. It stays there until that part is asked again.
11. **A reorganisation of the chain after a receipt** is not looked for again. The independent answer comes from a later block, which makes this unlikely.
12. **It is not a watchman.** It shows the state when you look. It sends no alarm and ends nothing by itself.

## What the page tells others

The host of the page sees which file is loaded. The RPC providers see which address is asked about. When somebody reads an amount, Zama's relayer sees which wallet asks for which encrypted value. The command line does the same, and not only with the two endpoints in `.env`: `verify` and `fix apply` also ask the public nodes of Sentio and thirdweb, and `disclosure` those and PublicNode. There are no analytics and no trackers. Decrypted amounts exist only in the open tab. The payments of our own demo treasuries are test money, and `data/seed.json` lists their amounts in plain text.

## What would have to change for mainnet

Heimdall refuses every chain but 97, on purpose. Before anybody uses it with real money:

1. **An outside audit of `ScopedDisclosure`,** and of the code that builds calls for a wallet.
2. **A new version of the contract** that also refuses amounts which the named token itself cannot read. Today only `disclosure check` finds them. Its comments should also name the delegate problem (point 6 above).
3. **Zama's mainnet addresses, relayer and terms.** All addresses in `cli/lib/chains.ts` are for testnet. We have not checked what the relayer asks for on mainnet.
4. **Paid or own archive nodes from two companies.** The free ones limit requests, forget old blocks for hours, and answer late.
5. **The size of the history.** The limits were tested with a simulated history for 31 January 2027 (`reports/p6-size.json`). Mainnet traffic is unknown. Above that, the files need a real host instead of GitHub Pages.
6. **Security headers.** GitHub Pages does not let us send any. A page for real money needs its own host, to forbid frames and to pin the policy.
7. **Reproducible releases,** so that a treasurer can check that the page is built from the published code.
8. **Real wallets and multisigs tested one by one.** So far one person has tried MetaMask on one treasury (`docs/MANUAL_TEST.md`). No other wallet and no multisig was tested.
9. **A list of trusted tokens for that chain,** and a rule for tokens that are not in it.

## Reporting a problem

Please open an issue in the repository. If a problem could show somebody's amount, do not describe it in public: say only that you found one, and how to reach you.
