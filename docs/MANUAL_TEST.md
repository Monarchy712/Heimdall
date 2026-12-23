# Manual test with a real MetaMask

Automated tests use a stand-in wallet. These 14 steps check the real one. Use testnet wallets only.

**When:** after `git push origin main`, once the workflow "Web app" is green in the Actions tab. Before that, the public site shows the older page, and some steps look different.

**Where:** the public site, `https://monarchy712.github.io/Heimdall/`.

**The treasury:** RECORDING_5, `0x967b16e95e3426A8cAC01555Ef06DA8090e99777`. It is made for this test, and no command of this project sends from it.

**Do not use** SHOWCASE (it stays as it is) or RECORDING_2 (it is for the video).

## Prepare

1. **Make a separate browser profile:** in Chrome, click your picture, then "Add new profile", then "Continue without an account". Install MetaMask there from `metamask.io`, and let it make a new wallet. Never type your own recovery phrase into it.
2. **Import the two test wallets:** open `.env` in your editor. Copy the text after `HEIMDALL_TEST_KEY_RECORDING_5=`. In MetaMask, open the account list, then "Add account or hardware wallet", then "Import account" with "Private key", and paste it. Name it "Treasury". Do the same with `HEIMDALL_TEST_KEY_SEED_BOOKKEEPER` and name it "Bookkeeper". Paste these keys nowhere else, and copy some other text afterwards to clear the clipboard.

## Test

| # | Do this | You should see |
|---|---|---|
| 3 | Choose "Treasury" in MetaMask. On the site, click "Connect MetaMask". In MetaMask's window, choose **all three accounts**: Treasury, Bookkeeper and MetaMask's own first one. Then approve | Your short address at the top |
| 4 | Click "Check my wallet" | "4 permissions you can end now", and "confirms all 4 findings" or more |
| 5 | Leave MetaMask on Ethereum. Open the Bookkeeper's permission ("Review and end") | "Your wallet is on another network", and a button that adds and chooses BNB Chain testnet |
| 6 | Switch MetaMask to "Bookkeeper" while this page is open | "This is not the treasury's wallet", and no button to end anything |
| 7 | Still as Bookkeeper: open "Payments", click "Read amount" on a cUSDCMock payment and sign | MetaMask shows a signature request, not a transaction. Then the amount |
| 8 | Switch to "Treasury". Open the Bookkeeper's permission, click "End this permission", and **reject** it in MetaMask | "Nothing was sent" |
| 9 | Click it again and confirm | "Ended, confirmed by …" after some seconds. Some seconds later, a line says what this account can still do. "Back to the overview" shows one permission less, without a reload |
| 10 | Switch to "Bookkeeper". In "Payments", read **another** cUSDCMock payment. Then click "Ask Zama's network anyway" and sign | First "Refused by the SDK's check of the access list". Then "Refused by Zama's relayer". No amount appears |
| 11 | Switch to "Treasury". End the operator without expiry, confirm, and reload the page at once | A line says that a transaction is on its way, or that it has ended. Nothing is lost |
| 12 | "Disclose a total": as auditor, enter the address of MetaMask's own first account. Token cUSDCMock. Check the period; if the page offers a shorter one, use it. Click "Disclose this total" | MetaMask first asks for a **signature**: your wallet reads the amounts, to find payments of 0, which would hide nothing. Then it asks for two transactions. At the end: "The auditor can read the total now", and a link |
| 13 | Switch to MetaMask's own first account and open the link. Click "Read total", then "Read amount" on one payment | COMPLETE, and the total. The single payment: "Refused by the SDK's check of the access list". Right after the total is made, the page can say NOT CONFIRMED instead of COMPLETE, if no second provider answers. That is correct. Look again after an hour |
| 14 | Open "Practice" with that same account, and click the button | "This wallet has no test BNB", with a link to the faucet. Afterwards, delete this browser profile |

**Why all three accounts in step 3:** a site learns only about accounts that you connected to it. If you switch MetaMask to another one, the page is not told, stays with the connected account and still shows its address at the top. That is expected, and nothing is signed by the wrong account: each request names the account that the page shows. But steps 6, 7, 10 and 13 cannot work then.

**If something differs,** write down the step, what the page said, and the transaction from MetaMask's activity list.

## The open steps, once more

After the first test, RECORDING_5 has 2 permissions left that it can end: "Former adviser" and "Payout bot with a limit". Steps 6, 8 and 11 work with the first one. Connect Treasury **and** Bookkeeper to the site first (step 3).

| # | Do this | You should see |
|---|---|---|
| 6 | As Treasury, open "Former adviser" ("Review and end"). Then switch MetaMask to "Bookkeeper" | "This is not the treasury's wallet", and no button to end anything |
| 8 | Switch back to "Treasury". Click "End this permission", and **reject** it in MetaMask | "Nothing was sent" |
| 11 | Click it again, confirm, and reload the page at once | A line says that a transaction is on its way, or that it has ended |

Step 7 cannot be repeated here: the Bookkeeper's permission has ended. The video does the same on RECORDING_2.

## Result, 23 Dec 2026

Samyaak ran it on the public site with a real MetaMask and RECORDING_5. "On the chain" means that I found the transaction there.

| Step | Result |
|---|---|
| 3, 4, 5 | Pass |
| 6 | Pass, on the second try, with both accounts connected |
| 7 | Not reported |
| 8 | Pass, on the second try |
| 9 | Not reported. On the chain: the Bookkeeper's permission ended in block 150,119,496, `0x0f713227e5c731cee3a5ea3060275eda77ab2432fa7adbea14afa3d8d23c0b81` |
| 10 | Pass: the refusal of Zama's relayer was shown |
| 11 | Samyaak says that it worked. On the chain: the operator without expiry ended in block 150,120,097, `0xd458e6afd2ce6d23f2201916c570e8095f1b77067c2ff9ce7d887c60233f5e76`. **The second try sent nothing:** up to block 150,230,535, RECORDING_5 has still sent 16 transactions, and "Former adviser" can still read. So this counts for the first try only |
| 12 | Pass: total number 21 |
| 13 | Pass: COMPLETE, the total was shown, and a single payment was refused by the SDK's check |
| 14 | Pass: "This wallet has no test BNB" |

- **A mistake of the page, now fixed:** while an amount was being asked for, "Received from …" stood in a column of single letters (`web/test/rows.web.ts`).
- **Open:** MetaMask showed a red warning sign next to "Request from monarchy712.github.io" in its signature request. We do not know its text yet, so we do not know the reason.
