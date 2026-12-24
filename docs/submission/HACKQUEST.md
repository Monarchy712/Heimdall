# The HackQuest form

Draft, 23 Dec 2026.

> **We have not seen the form.** Its field names, their order and their length limits are unknown, because the form needs a sign-in. The texts below are cut to common lengths. Check each limit before you paste.
>
> **The app link** shows a change only after `git push origin main` and a green workflow run.

## The four links

| | |
|---|---|
| Code | https://github.com/Monarchy712/Heimdall |
| App | https://monarchy712.github.io/Heimdall/ |
| X post | [TO ADD] |
| Video | [TO ADD] |

Track: Zama. Network: BNB Chain testnet (chain 97). Built by one person, with an AI coding assistant.

## Name

Heimdall

## One line

See who can read your confidential tokens on BNB Chain testnet, who can move them, and end what can be ended.

## Short description

Confidential tokens (ERC-7984) hide amounts. They do not show who can still read them. Heimdall lists every permission it finds for a wallet: who can move its tokens, who can read its encrypted amounts, why, and since which transaction. The holder can end what can be ended, and show an auditor an encrypted total without showing the payments. Testnet only.

## Long description

A treasury that holds confidential tokens gives access away over time: to a bookkeeper, a payment bot, an auditor, an app. Public events of Zama's access list and of the tokens record all of it, but we found no wallet or explorer that shows the full list. Some of that access never ends by itself, and some can never be taken back.

Heimdall reads the whole access list and every transfer, operator and observer event of the confidential tokens, rebuilds who may read and who may move what, and sorts it into three groups: what you can end now, what only somebody else can end, and what stays for good. Each finding shows the reason and the transaction behind it.

The holder ends a permission with one transaction. Heimdall calls it ended only after a provider that did not supply the history confirms it. If an auditor needs a number, the holder can disclose the encrypted total of a period. The auditor can read the total, and is refused on a single payment.

There is a web page, which needs no wallet to look, and a command line, which can check the result against the chain's own functions.

The demo treasury in the app is ours. We planted every problem in it.

## Problem

"Encrypted" does not mean "only I can read it". On ERC-7984 tokens, others can get access as an operator, a delegate, an observer, or through a permanent grant. We found no place where a holder can see the full list.

This happens in practice. Of 1,573 testnet wallets with confidential tokens, 240 (15.3%) have a transfer or balance that an account needing review can read, **excluding likely payers**. This is testnet activity, not real money. One contract is behind 44 of the 240, and no other account is behind more than 10.

## Solution

1. **List.** Heimdall reads every event of Zama's access list on this chain. It does not only check accounts that somebody already suspects.
2. **Explain.** Every account that needs review gets a reason, and the transaction that proves it.
3. **End.** One transaction per permission, with an independent check afterwards.
4. **Disclose less.** An encrypted total in place of access to every payment.

## How Zama's FHEVM is used

- **The access list (ACL)** is the subject. Heimdall decodes its events (`Allowed`, `AllowedForDecryption`, delegations and revocations) and checks the result with its view functions (`persistAllowed`, `isHandleDelegatedForUserDecryption` and others).
- **`ScopedDisclosure`,** our own contract, adds encrypted amounts (`FHE.add` on `euint64`) and allows the result to the auditor and the holder. The amounts are not decrypted on the way.
- **User decryption** with Zama's SDK 3.10.0 and relayer, in the browser: by the holder, by a delegate, and by the auditor.
- **"Ask Zama's network anyway"** skips the check in the SDK and sends the request to Zama's relayer. So a refusal is shown to come from Zama's side, not only from our page.
- **Zama's token list** on this chain decides whether a token is named as listed.

## Contracts, BNB Chain testnet

| Contract | Address | Whose |
|---|---|---|
| ScopedDisclosure, version 2 | [`0x1aa5af7cf5b5f083d06fee35f062571f86f26b88`](https://testnet.bscscan.com/address/0x1aa5af7cf5b5f083d06fee35f062571f86f26b88), source [verified on Sourcify](https://repo.sourcify.dev/97/0x1AA5AF7Cf5B5f083d06FeE35f062571f86F26b88) | ours |
| ScopedDisclosure, version 1, replaced | `0x9a602c8e7cd7ed9357b2e23d0704bd3d6ebeda1e` | ours |
| Demo payment app | `0xb89efdce7852a0ebddcd2421dc7c1d96a99353ee` | ours |
| Three demo tokens, to show and test problems | `0x7c80478deb1ddcef31d2f4f6a62b32942ec9924a`, `0xcf7318d550d87aaf10420cc02cbd5508651e75e3`, `0x1f5ee0ab9a936dde81d6db282b69d1ce4f0cd6db` | ours |
| Access list (ACL) | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | Zama |
| cUSDCMock, the main token in the demo | `0xbD875FBC6048461f703691793049Da082CeF9e78` | Zama |

## Try it in 2 minutes

Without a wallet:

1. Open https://monarchy712.github.io/Heimdall/ and click "Open the demo".
2. Read the first line. It says how many permissions can be ended, and by whom.
3. Click "Review and end" next to one account. You see why it has access, and the transaction. Nothing can be sent without the treasury's wallet.
4. Open "About this data". It says what was checked, and what was not.

With a wallet and a little test BNB: click "Try it with a test wallet" on the start page. You give one harmless permission, find it, and end it.

On the command line, with Node 22.12 or newer and no key:

```bash
git clone https://github.com/Monarchy712/Heimdall.git && cd Heimdall && npm ci --ignore-scripts
```

```bash
npm run heimdall -- scan 0xb00C0F7a9CeeF24c0BaCE8F1c13b472daB59aCe9
```

## What stays encrypted, and who can decrypt it

| | Encrypted? | Who can decrypt it | For how long |
|---|---|---|---|
| Amount of a payment | yes | both sides, the token contract, an observer of either side, an app that moved the payment if it kept its access, and everyone whom one of these lets in | a single amount: for good. Through a delegation: until it ends |
| Balance | yes | the holder, the token contract, the holder's observer, and everyone whom one of these lets in | for good, but each payment makes a new balance |
| Limit of an operator | yes | the holder, the operator and the token contract, and everyone whom one of these lets in | for good |
| Total for an auditor | yes | the holder, the auditor and our contract, and everyone whom one of these lets in | for good |
| Payments inside a total | yes | as before. The auditor does not get access to them. Our contract keeps access and has no function that passes it on, but a delegate that the holder, or a payer, makes for that contract can use it | for good |
| Amount that is wrapped or unwrapped | no | everyone | for good |
| Addresses, tokens, times, number of payments, permissions, labels | no | everyone | for good |

"Can decrypt" is permission. The public cannot see who has decrypted something, because decrypting leaves no public trace. Zama's relayer sees which wallet asks for which encrypted value. The operators of Zama's key servers can decrypt together.

## The judging points

**Use case.** A treasurer has to answer "who can see our payments?" for a boss or an auditor, and after somebody leaves. On ERC-7984 that answer is spread over thousands of public events. Heimdall gives it for one address, with a reason for each account.

**Confidentiality design.** Heimdall needs no secret to work: the list comes from public events. On the page, amounts are decrypted only in the open tab, after a signature, and are never stored. The disclosure contract gives out one encrypted total and refuses three things that would show a payment: fewer than 2 amounts, an amount already used for the same auditor, and one the auditor can already read. The page also refuses a total with fewer than 2 payments above 0. Whoever calls the contract without Heimdall does not get that check. What Heimdall cannot stop is written down, for example an auditor who knows all payments but one.

**It works from end to end.** On testnet, in Chrome and Firefox: a delegate read a payment, the holder ended the access, an independent provider confirmed it about 5 seconds after the click, and another payment was refused by the SDK and by Zama's relayer. An auditor then read a total of 9 payments, equal to their sum, and the SDK's check refused a single payment. This was the public site, with a treasury that we had seeded and a stand-in wallet in place of MetaMask. The rebuilt list was compared with the chain for 8 addresses, 3 of them our own demos, with 0 mismatches.

**User experience.** No wallet is needed to look. The first line says what can be ended now. Before a transaction, the page says what it does and what it cannot undo. A refusal names who refused, and a busy service is never called a refusal. The layout was checked at phone width and in dark mode, and a permission can be ended with the keyboard alone.

**Mainnet readiness.** Not ready, on purpose: every transaction is locked to chain 97. The steps are known, see the next section.

## Limits

- It cannot make anyone forget an amount, and it cannot undo a permanent grant.
- It does not hide addresses, times or the number of payments.
- Nobody outside has audited it. During the work, AI agents looked for problems and wrote failing tests. That does not replace an audit.
- If money is received and then paid on, two totals can hold the same number. An auditor who gets both may learn a single payment. The page says so before the holder signs, but it cannot detect it.
- It depends on free public providers. If they do not answer, the page says that it is not up to date and switches the fixes off. The same happens if GitHub starts no data run for about a day.
- Looking has witnesses: GitHub sees which file is loaded, the providers see which address is asked about, and Zama's relayer sees who asks for which encrypted value.
- An address with more than about 15,000 events is too large for the page. The command line reads it.
- Real MetaMask was tried by hand, by one person on one treasury. Connecting, the relayer's refusal, making a total and reading it as its auditor worked. Not confirmed yet with MetaMask: reading a payment as the delegate, and what the page shows right after a permission has ended. The chain shows that it ended. [Change this after the video, which does both.]

## What mainnet would need

An outside audit of the contract and of the code that builds calls for a wallet. A new version of the contract that also refuses amounts of another token. Zama's mainnet addresses, relayer and terms. Archive nodes of our own or paid ones, from two companies. A real host with security headers. Tests with real wallets and multisigs. The full list is in `docs/THREAT_MODEL.md`.

## Reused work

- **Janus,** an earlier MIT project by the same author: parts of `cli/lib` (log fetcher, range ledger, hashing, logging, RPC client). Each file says so on its first line.
- **OpenZeppelin confidential contracts** (MIT): unchanged copies in `src/vendor`, used by one demo token, and the package for the other demo tokens.
- **Zama's fhevm-foundry-template:** the Foundry configuration.
- **Zama's SDK** in the web page (BSD-3-Clause-Clear, no patent rights).

Apart from this list, the npm packages in `package.json` and the Solidity libraries in `foundry.toml`, everything was written for this hackathon.

> For you: the commits name the AI assistant as co-author, so the line under the links says it too. Check whether the rules ask for more.
