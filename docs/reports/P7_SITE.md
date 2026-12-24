# P7-D: the real site, 23 Dec 2026

Tested from this computer between 08:01 and 08:51 UTC, and again after the next push, 09:17 to 09:22 UTC. thirdweb had no free requests left for it that day, and OnFinality refused the data job's questions, so the page here depended on PublicNode for new events.

## Answers

| Question | Answer |
|---|---|
| Did the push work? | **Yes.** Run [51279136452](https://github.com/Monarchy712/Heimdall/actions/runs/51279136452), 14 minutes, 12 of them for the data. The published commit is the pushed one, `26144f8` |
| Same scan hashes as the command line? | **Yes, 8 of 8 in Chrome and in Firefox,** since the push of `89f7619`. Before it, 0 of 8: one mistake in the data job, found and fixed (below) |
| Full live flow on the public site? | **Yes,** 12 of 12 steps in Chrome (125 s) and in Firefox (174 s), on RECORDING_8, with a stand-in wallet |
| A judge's first visit | **5 of 5 up to date,** after 3.9, 5.5, 4.5 (Chrome: visits 1, 3, 5) and 5.5, 6.0 s (Firefox: visits 2, 4) |
| Three scheduled runs in a row? | **Yes.** The three runs that GitHub started by plan after the push all worked: [12:24 UTC](https://github.com/Monarchy712/Heimdall/actions/runs/51331462468), [19:20 UTC](https://github.com/Monarchy712/Heimdall/actions/runs/51417424853) and [23:51 UTC](https://github.com/Monarchy712/Heimdall/actions/runs/51467469347). But it starts few of them: 3 of 45 planned ones up to 22:18 UTC |

## After the push of `89f7619`

- **The run:** [51294833534](https://github.com/Monarchy712/Heimdall/actions/runs/51294833534), 3 minutes, 77 s of them for the data. The site shows that commit, and data up to block 150,125,819.
- **The hashes:** this computer built the same history up to that block (tape `58d05f7f22ed…`, contract list `a58135780112…`, both equal to the site's) and scanned the 8 addresses. The live page gave the same 8 hashes, in both browsers.
- **The payment row,** on the live page of total 20 while an amount was asked for: at 375, 720, 900, 1160 and 1520 px, "Received from …" had 230 px or more, in both browsers. The wallet was a stand-in that never answered.
- **A first visit:** up to date after 3.5 s (Chrome) and 4.3 s (Firefox).

## The same evening: slow or red with older data

At 22:18 UTC the saved history was 3 hours old, because GitHub had started no run since 19:20. The live page needed 37 to 39 s, or showed the red box (3 of 6 visits), also after pauses of 2 minutes. **Cause: PROVEN.** One visit asked PublicNode more than 300 questions, PublicNode refused, and thirdweb had no free requests left for this computer. A visitor with free requests at thirdweb would have waited, but not seen the red box. That is LIKELY, not tested.

**Fixed in `cli/core/load.ts`:** one question for all token events of ten contracts, not three that name the holder. Same events, a third of the questions. With the live data and the real providers: 4.1 s in Chrome, 5.7 s in Firefox. **Live since 23 Dec, 23:04 UTC** (commit `5f4b595`, [run 51458028296](https://github.com/Monarchy712/Heimdall/actions/runs/51458028296), 9 minutes): up to date after 3.9 s in Chrome and 4.1 s in Firefox, with 43 questions for one visit. With a history older than about 7 to 14 hours, the page still depends on thirdweb.

## Mistakes found and fixed

1. **The site called a contract a wallet.** `0x00004d58290854c5e9880f4b5b1993c6ad8b0000` is a smart wallet that was paid before it existed. The data job looked at each address only when it first appeared, so it never noticed the code. **Cause: PROVEN.** The event lists were identical (`fd0a386e…`); with only the hash of the contract list replaced, all 8 reports were identical too. So nothing on these 8 pages was wrong, but the page of another address could have been: a contract is never taken for the owner of a value. Now every address that is no contract yet is asked about again, 3 questions for 2,576 addresses. `cli/lib/meta.ts` (`toAsk`), `cli/test/site.test.ts`.
2. **The row of a payment collapsed** while an amount was asked for (found by Samyaak with MetaMask). The last column was as wide as its content, so a long sentence left 0 px for "Received from …". It happened on the Payments page and on the page of a total, and with very large amounts too. Now no column depends on its content. `web/test/rows.web.ts` measures every state at 12 widths from 320 to 1920 px, in both browsers. With the old style, 4 of its 5 tests fail.
3. **Three tests judged speed by the clock, and one more had a time limit that a slow computer can reach.** On battery, `npm test` failed twice. The data job runs the tests as well, so this could have stopped it. The speed tests now compare 8 with 64 times, not 4 with 16, and measure again before they fail. With the original slow code they still fail (62 and 34; the limit is 24, the real code gives 7 to 9). My sentence of this morning, that only one more test depended on speed, was wrong.

## Load times over the internet

| Browser, address | First result | Checked against the chain |
|---|---|---|
| Chrome, SHOWCASE | 0.5 s | 4.0 s |
| Chrome, the largest of the 8 | 1.0 s | 4.2 s |
| Chrome, SHOWCASE, simulated fast 4G | 1.0 s | 5.1 s |
| Chrome, SHOWCASE, simulated slow 4G | 3.2 s | 11.2 s, alone |
| Firefox, SHOWCASE | 1.2 s | 5.4 s |
| Firefox, the largest of the 8 | 0.7 s | 5.0 s, alone |

**Two of these loads were red at first** ("not up to date", after 31.7 and 19.1 s), when I made six in 70 seconds. Alone, both were fine. In a repeated burst, PublicNode answered 429 "Rate limit exceeded" on the sixth load, and the page then needed 14 s. That this was also the reason for the two red loads is LIKELY: I had not recorded their answers. Somebody who opens the page once does not cause it. Several people behind one address could, on a day when thirdweb has no requests left for that address.

## What still depends on GitHub

- **The scheduled runs.** 3 of 45 planned ones have started from 22 Dec, 18:35 UTC, to 23 Dec, 22:18 UTC. The first failed for a reason that is fixed, the other two worked. Why GitHub left out the others is UNKNOWN: the workflow is active, and the plan is in the file on `main`. The page can bridge about 27 hours without a run. The older the data, the more questions it asks PublicNode, and the likelier is a red box.
- **The data of 23 Dec, 19:25 UTC** is too old for the page after 24 Dec, 22:55 UTC (25 Dec, 04:25 IST).
- **If GitHub starts none:** open "Actions", "Web app", "Run workflow". This does the same as a scheduled run.

## The MetaMask test

Results and open points are in `docs/MANUAL_TEST.md`. Total number 21, which he made, is right: its 7 payments add up to 240,880.00.

**The account switch is expected.** With Treasury connected, the page stays with Treasury when MetaMask changes to an account that is not connected. A site sees only the accounts that the person authorized for it ([MetaMask, `eth_accounts`](https://docs.metamask.io/metamask-connect/evm/reference/json-rpc-api/eth_accounts/)). MetaMask's pages do not describe this very case, so this is a conclusion from that rule, and it fits what he saw. Our requests name the account that the page shows. The guide was wrong: it did not say that all three accounts must be connected. It does now. `docs/submission/DEMO.md` said it already.

## New transactions, all from RECORDING_8, its payer and the demo accounts

- Firefox: [access for the contract](https://testnet.bscscan.com/tx/0x9c527e27401177e6dabf72d38454189127988ba3020718c81fcc36d8a812e8e7), [access ended](https://testnet.bscscan.com/tx/0xbb7c8de84e68a17d0102aa4c8ead4ae7bdf6bb1e327fde8a021cbef700c8b909), [total 19](https://testnet.bscscan.com/tx/0x7e83e6fe5cca5de4b741ad4f934b9de969d1fe23d9843a91540818ebc97497cc)
- Chrome: [the bookkeeper's permission given back](https://testnet.bscscan.com/tx/0xd417755d7117517a96be06d4bd7965e69b3edeb639aa63f9635e7dac2d4cb9a5), so that this browser had one to end too, [ended](https://testnet.bscscan.com/tx/0xe8738d2dd6fac7428c92f03303f3e20206c79527309f2eda541c40787490d31b), [total 20](https://testnet.bscscan.com/tx/0x3b9fa71d0b7a42752e2fbd620b4d80ada714d795d07ac634bf3a2e711c685b60)
- No new treasury. SHOWCASE and RECORDING_2 sent nothing. RECORDING_5 was used by Samyaak only.

## Test results

```
npm run lint                               exit 0
npm test                                   Test Files 45 passed (45), Tests 544 passed (544)
npm run test:web                           Test Files 17 passed | 1 skipped (18), Tests 274 passed | 72 skipped (346), 133 s
clean clone, 4 processors, no .env         lint and npm test exit 0: 538 passed | 6 skipped (544); build:web exit 0
site data --published <the public site>    exit 0 after 477 s; block 150,121,011; 9,243 new events confirmed by PublicNode
site check dist/site                       4,133 files, leaks []
web/test/same.ts chrome, firefox           8 of 8 the same, 8 of 8 the same (corrected data, on this computer)
```

No Solidity changed, so `forge test` was not run. The 72 skipped tests are the pictures of every screen.
