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
| 3 | Choose "Treasury" in MetaMask. On the site, click "Connect MetaMask" and approve | Your short address at the top |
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

**If something differs,** write down the step, what the page said, and the transaction from MetaMask's activity list.
