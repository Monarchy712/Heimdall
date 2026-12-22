# Manual test with a real MetaMask

Automated tests use a stand-in wallet. These 15 steps check the real one. Use testnet wallets only.

**Where:** the public site, `https://monarchy712.github.io/Heimdall/`. Before it is published, run `npm run preview:web` and open the address it prints.

**Do not use** SHOWCASE (it stays as it is) or RECORDING_2 (it is for the video).

## Prepare

1. **Make a new test treasury:** `npm run heimdall -- seed make recording`. It takes about two minutes and prints a name, such as RECORDING_5, and an address. Write down the address.
2. **Make a separate browser profile:** in Chrome, click your picture, then "Add new profile", then "Continue without an account". Install MetaMask there from `metamask.io`, and let it make a new wallet. Never type your own recovery phrase into it.
3. **Import the two test wallets:** open `.env` in your editor. Copy the text after `HEIMDALL_TEST_KEY_RECORDING_5=`. In MetaMask, open the account list, then "Add account or hardware wallet", then "Import account" with "Private key", and paste it. Name it "Treasury". Do the same with `HEIMDALL_TEST_KEY_SEED_BOOKKEEPER` and name it "Bookkeeper". Paste these keys nowhere else, and copy some other text afterwards to clear the clipboard.

## Test

| # | Do this | You should see |
|---|---|---|
| 4 | Choose "Treasury" in MetaMask. On the site, click "Connect MetaMask" and approve | Your short address at the top |
| 5 | Click "Check my wallet" | "6 permissions you can end now", and "the chain agrees". Two of the six end by themselves after three minutes, so it can also say 5 or 4 |
| 6 | Leave MetaMask on Ethereum. Open the Bookkeeper's permission ("Review and end") | "Your wallet is on another network", and a button that adds and chooses BNB Chain testnet |
| 7 | Switch MetaMask to "Bookkeeper" while this page is open | "This is not the treasury's wallet", and no button to end anything |
| 8 | Still as Bookkeeper: open "Payments", click "Read amount" on a cUSDCMock payment and sign | MetaMask shows a signature request, not a transaction. Then the amount |
| 9 | Switch to "Treasury". Open the Bookkeeper's permission, click "End this permission", and **reject** it in MetaMask | "Nothing was sent" |
| 10 | Click it again and confirm | "Ended, confirmed by …" after some seconds. "Back to the overview" shows one permission less, without a reload |
| 11 | Switch to "Bookkeeper". In "Payments", read **another** cUSDCMock payment | "Refused by the SDK's check of the access list" |
| 12 | Switch to "Treasury". End the operator without expiry, confirm, and reload the page at once | A line says that a transaction is on its way, or that it has ended. Nothing is lost |
| 13 | "Disclose a total": as auditor, enter the address of MetaMask's own first account. Token cUSDCMock. Check the period, use the period that is offered, and confirm both requests | "The auditor can read the total now", and a link |
| 14 | Switch to MetaMask's own first account and open the link. Click "Read total", then "Read amount" on one payment | COMPLETE and the total. The single payment is refused |
| 15 | Open "Practice" with that same account, and click the button | "This wallet has no test BNB", with a link to the faucet. Afterwards, delete this browser profile |

**If something differs,** write down the step, what the page said, and the transaction from MetaMask's activity list.
