# The video

Draft, 23 Dec 2026. **2:45 planned, 2:50 at most.** Simple words, spoken calmly. `node docs/submission/count.mjs` counts the words.

**What was rehearsed:** the steps from 0:00 to 2:24, on 23 Dec 2026 at 02:06 UTC, in one tab, on the real testnet with Zama's real relayer, on another treasury with the same planted problems (RECORDING_8). The page ran on this computer. The wallet was a stand-in that answers at once: **MetaMask itself was not rehearsed,** and neither was the last screen. Times and transactions: `reports/p7-rehearsal.json`. On RECORDING_2 itself, the same screens were opened up to the preview of the total, with a wallet that signs and sends nothing. No file records that look.

## Script

Every table row starts with the click. "→" marks an account change in MetaMask, "✎" a signature, "⛓" a transaction.

| Time | Click | On screen | Say exactly |
|---|---|---|---|
| 0:00 | nothing. Tab 1, start page | "See who can move your confidential tokens, and who can read your encrypted amounts." | Confidential tokens hide your amounts. They don't tell you who can still read them. Maybe a bookkeeper you gave access to last year. Maybe a bot that can move your tokens. I built Heimdall to show both, on BNB Chain testnet. |
| 0:18 | "Open the demo" | The line "This is a demo treasury", then "4 permissions you can end now" | This is a demo treasury. I planted every problem in it myself. |
| 0:24 | scroll slowly to "Can move your tokens", then "Can read your new payments", then "Can read only past amounts" | the three lists | Two accounts can move its tokens. One has a limit. The other never expires. These can read new payments. And these keep some past amounts for good. Nobody can undo that, and Heimdall says so. |
| 0:44 | Tab 2 (RECORDING_2, "Payments", wallet on Bookkeeper). "Read amount" on any payment marked cUSDCMock and "encrypted" ✎ | the amount appears | This is a second test treasury, with the same planted problems. First I am the bookkeeper. I sign, and I can read this payment. |
| 0:58 | → Treasury. "Overview", then "Review and end" next to the Bookkeeper | "This account can read your new payments", why, and the transaction | Now I am the treasurer. Here is what the bookkeeper can do, and the transaction that allowed it. |
| 1:08 | "End this permission" ⛓ | "Ended, confirmed by …" | I end it. It only counts as ended when a provider that did not supply the history says so. What the bookkeeper has already read stays known. No tool can change that. |
| 1:23 | → Bookkeeper. "Payments". "Read amount" on **another** cUSDCMock payment | "Refused by the SDK's check of the access list" | The bookkeeper tries another payment. Refused, by the check in Zama's SDK. But that check runs in my own page. |
| 1:33 | "Ask Zama's network anyway" (✎ only if the page was reloaded) | "Refused by Zama's relayer" | So I skip it, and ask Zama's relayer directly. Also refused. |
| 1:42 | → Treasury. "Disclose a total". **Token: choose cUSDCMock** (the form starts with another one). Paste the auditor's address, type the label "Q4 income". "Check this period" | "One number: the sum of 7 payments received in cUSDCMock" | My auditor still needs a number. Not the payments, only their total. I choose the auditor and the days, and Heimdall tells me what this could give away. |
| 1:56 | "Disclose this total" ✎ ⛓ ⛓ | "The auditor can read the total now" | I sign, and the page checks the amounts first. Then a contract adds them while they stay encrypted. |
| 2:08 | → Auditor. "See what the auditor sees". "Read total" ✎ | "COMPLETE …", then the total | Now I am the auditor. I can read the total. The page confirms that it holds every payment that I could not already read. |
| 2:18 | below, in "The payments in it stay encrypted": "Read amount" on one ✎ | "Refused by the SDK's check of the access list" | One single payment? Refused, by the same check. |
| 2:24 | Tab 3 (the README on GitHub), "Three results", point 2 | "0 mismatches", "5 real ones and 3 of our demo treasuries" | Is the list right? The command line compared it with the chain's own answers, for eight addresses. Three are my own demos. Zero mismatches. |
| 2:34 | scroll to "What Heimdall does **not** do" | that sentence | It cannot make anyone forget. It does not hide who paid whom. It is testnet only, and nobody outside has audited it. Heimdall. See who can see. |
| 2:45 | end | | |

## Pop-ups, account changes and waiting

| | Count | Where |
|---|---|---|
| MetaMask signatures | 4 | Bookkeeper reads · before the total · auditor reads the total · auditor tries one payment |
| MetaMask transactions | 3 | end the permission · let the contract use the payments · the total |
| Account changes | 4 | Treasury · Bookkeeper · Treasury · Auditor |
| Connecting | 0 in the video | done before, with all three accounts |

If MetaMask shows an eighth pop-up at "Ask Zama's network anyway", sign it. That happens if the page was reloaded after the first read.

| Waiting, measured in the rehearsal | Seconds |
|---|---|
| Open the demo, until every finding is confirmed | 2.5 |
| Read the first amount | 5.2 |
| End the permission, until "Ended, confirmed by" | 3.6 |
| Refused by the SDK | 0.3 |
| Refused by Zama's relayer | 3.4 |
| Check this period | 11.4 |
| Disclose this total, all three pop-ups answered at once | 13.7 |
| See what the auditor sees, until COMPLETE | 12.7 |
| Read the total | 3.8 |
| Auditor refused | 0.5 |

A person needs a few seconds more for each pop-up. This was not measured.

## Cuts

**Allowed,** always with a small text on the picture such as "waited 12 s":
- MetaMask's list of accounts at the four changes.
- The waiting after "Check this period", "Disclose this total" and "See what the auditor sees".

**Never cut:**
- between "End this permission" and "Ended, confirmed by …": this time is part of the claim;
- between a click on "Read amount" and the refusal;
- an error message. If one appears, record the scene again, or keep it and say what happened.

Do not speed anything up without a text that says so.

## If it gets longer than 2:50

Nobody has measured the script with real pop-ups. Leave out, in this order: the scrolling at 0:24 (say only the first two sentences), the sentence "Here is what the bookkeeper can do, and the transaction that allowed it", and the auditor's single payment at 2:18. Never leave out the last lines about what it cannot do.

## Prepare

One day before:

1. The site is up to date: open the demo. It must say "confirms all 11 findings", and no "This is not up to date".
2. A separate Chrome profile with MetaMask, as in `docs/MANUAL_TEST.md`, steps 1 and 2. Import `RECORDING_2` as "Treasury" and `SEED_BOOKKEEPER` as "Bookkeeper". MetaMask's own first account is "Auditor".
3. Do the MetaMask test on RECORDING_5 first: it has the same clicks. Name that account "Treasury test", so that you cannot mix them up. **Skip the end of step 14:** do not delete the profile yet.

On the day, before recording:

4. Treasury has test BNB. The three transactions of the rehearsal cost 0.0001 tBNB together, and RECORDING_2 has 0.0037. The two others need none.
5. Open tab 2: `https://monarchy712.github.io/Heimdall/#/a/0x9F0620fEd21e57060FA2C3a7a41E5D8bBb6153B0/payments`. Click "Connect MetaMask" and tick **all three accounts**. Choose BNB Chain testnet. Then choose "Bookkeeper".
6. Open tab 1: the start page. Open tab 3: `https://github.com/Monarchy712/Heimdall#three-results`.
7. Copy the auditor's address to the clipboard.
8. Browser zoom 125%, window 1280 × 720 or larger, bookmarks bar hidden, notifications off.
9. Wait one minute after opening the tabs. PublicNode takes about 300 to 400 questions in a minute. A page asks 45 of them for each 10,000 blocks (75 minutes) since the saved history, so several open pages can use them up.
10. **Never open MetaMask's "Show private key" or `.env` while recording.**

RECORDING_2 works once: after the permission has ended, the scene at 0:44 cannot be recorded again on it. If the take fails after 1:08, make another treasury (`npm run heimdall -- seed make recording`), commit `data/seed.json` and `data/labels.json`, push, wait until the workflow is green, and use that one.

## If something is slow or fails

| What you see | What to do |
|---|---|
| "Waiting" for more than 15 seconds | keep recording. Cut later, with the text |
| "This is not up to date" | do not record. Click "Try again" after a minute. If it stays, look at the newest run under Actions: a red one names the reason |
| "No answer" instead of a refusal | this is not a refusal, and the page says so. Click "Try again". Never present it as a refusal |
| "NOT CONFIRMED" instead of "Ended" | click "Read the chain again". The access may be over, but nobody independent has said so |
| "NOT CONFIRMED" instead of "COMPLETE" | no second provider answered for the newest blocks. Reload after a minute, or leave out the sentence "The page confirms …" |
| MetaMask is on another network | the page offers a button that changes it |
| "This is not the treasury's wallet" | the wrong account is chosen in MetaMask |
