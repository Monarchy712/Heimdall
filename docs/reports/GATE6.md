# GATE 6 report

23 Dec 2026, chain 97, saved history up to block 150,032,891. **Decision: GO,** for everything that does not need your push. One known exception, C1-3, needs your judgment.

| GO condition | Result |
|---|---|
| A1 to A5 are fixed with tests, and the simulated history of 31 January stays inside the limits | **Yes.** 112 MB and 97 s at the last day's growth, 199 MB and 178 s at double that. Limits: 300 MB and 20 minutes |
| A hidden payment and a fake token can no longer give a green COMPLETE | **Yes.** `cli/test/total.test.ts`, `cli/test/audit-page.test.ts`, and both on the page in Chrome and Firefox (`web/test/pay.web.ts`, `web/test/audit-page.web.ts`) |
| No open audit finding that could leak an amount, send a wrong call, or show a false "ended" or "complete" | **Yes, with one exception that you should know:** if a payment is paid on, two totals can share a number and be subtracted (C1-3). The contract cannot see it, and Heimdall documents it but does not detect it. Of 88 findings, 82 are fixed, 5 are accepted, and 1 was only something to check |
| Every README command works in a clean clone | **Yes.** Every command was run in a new clone, in a folder whose name has a space. That found three mistakes, all fixed (Part E). `fix apply` and `disclosure create` sent real transactions from there, on the new test treasury RECORDING_7 |
| Every acceptance criterion has current evidence | **Yes.** Table in `docs/SPEC.md` |
| The real site passes B1, and 3 scheduled runs worked | **Not proven.** It needs your push |

## NOT YET PROVEN

1. **Today's page on the real site.** The site shows the page of phase 5. Its hashes, load times over the internet and the live flow there are not measured.
2. **Scheduled runs.** GitHub has started none since your push on 22 Dec at 18:35 UTC, although the published schedule asks for one at minute 17 of every hour (last look: 22:52 UTC, 22 Dec). The schedule is written correctly, but GitHub does not guarantee the time. If none starts after your next push either, the smallest fix is a second time in the schedule, or a click on "Run workflow" now and then. The page reads newer events itself for about one day after the last run. Later than that, it shows the saved state and says "This is not up to date". So the runs matter.
3. **MetaMask.** No results yet. RECORDING_5 is ready.
4. **BscScan.** Sourcify has verified the contract's source and passed it on. We could not read the result on BscScan.

## Part A: corrections

| | What was wrong | Fix | Test |
|---|---|---|---|
| A1 Size | One file per address, uncompressed. The site grew by 12 to 47 MB a day and would have passed GitHub's limit in January | Compressed files, 4,096 shared ones, a limit on events, and warnings 14 days ahead (ADR-017) | `pack`, `limits`, `site`, `load` in `cli/test`, and `web/test/load.web.ts` |
| A2 False COMPLETE | One provider was enough. If it left out a payment, the page still said COMPLETE | Two providers must name the same payments. Otherwise: confirmed up to which block (ADR-018) | `total.test.ts`, "a hidden payment never gives COMPLETE" |
| A3 Fake token | A contract that called itself cUSDCMock got a green verdict | The verdict itself says "but this token is not in Zama's list", shows the address, and is never green. Our own demo tokens get the same | `total.test.ts`, `pay.web.ts` |
| A4 Wording | "Refused by the chain" when it was our page's SDK | Every sentence names who refused or confirmed: the SDK's check, Zama's relayer, or a provider by name | `pay.web.ts`, `disclosure.test.ts` |
| A5 Demo label | A direct link into SHOWCASE did not say that it is a demo | A line at the top of every one of its screens | `pay.web.ts` opens 6 screens by direct link |

**Site size.** The simulation repeats the last day's events until 31 January 2027, and then runs the hourly job once (`reports/p6-size.json`, ADR-017):

| | Limit | Today | 31 January, last day's growth | 31 January, double |
|---|---|---|---|---|
| Events | | 224,758 | 2,712,402 | 5,193,842 |
| Whole site | 300 MB | 21.7 MB | 112 MB | 199 MB |
| Job, without the providers | 20 min | 11 s | 97 s | 178 s |
| Memory of the job | 16 GB at GitHub | 0.8 GB | 4.3 GB | 5.5 GB |
| Page load, slow 4G, slowest of 4 addresses | | | 7.6 s | 8.7 s |

The real job also waits 1 to 2 minutes for the providers, and runs the tests first. Before phase 6 the site had 171 MB for a tenth of the January events.

**The simulation found a mistake that we had made while fixing the audit's findings.** The program went through all permissions of the chain again for each address. With double growth the job ran out of memory here (limit 5.2 GB; GitHub's job has 12 GB). It is fixed and has a test (`site.test.ts`). The 8 scan reports stayed the same, byte for byte.

## The public site

| | |
|---|---|
| Hashes | The page built today gives the command line's hash for 8 of 8 addresses, in Chrome and Firefox, **on this computer** |
| Load over the internet | not measured, see above |
| First publish | Your push of phase 5 ran on 22 Dec 2026, 18:35 UTC, and succeeded. The build took 3.5 minutes ([run 51137934894](https://github.com/Monarchy712/Heimdall/actions/runs/51137934894)) |
| Scheduled runs | none yet, see above |
| Rehearsal of the next run | On this computer, from the published site, with the real providers and with thirdweb used up: 105 s, 5,989 new events, confirmed by a provider that did not collect them |

### The live flow

RECORDING_6, `0x0809B07B29B7f462FCFE9e2bC07a96345f1b2A54`, with the real chain and Zama's real relayer. The page ran on this computer. Everything is in `reports/p6-live.json`.

| Step | Chrome | Firefox |
|---|---|---|
| The delegate reads one payment, the right amount | 5.8 s | 10.3 s |
| The holder ends the access: click to independent confirmation | 5.0 s | 4.9 s |
| … to "no other way in", from a new reading of the chain | 15.8 s | 6.7 s |
| The delegate is refused on another payment by the SDK's check | 0.4 s | 0.7 s |
| **"Ask Zama's network anyway": refused by the relayer itself (B3)** | 3.6 s | 4.1 s |
| A total for somebody who could read the payments is refused | yes | yes |
| A total of one real and one empty payment is refused, nothing is sent | yes | yes |
| The holder discloses a total of 9 payments | 15.3 s | 14.4 s |
| The auditor sees COMPLETE and reads the right total | 6.1 s | 8.2 s |
| The auditor is refused on a single payment | 0.6 s | 1.2 s |

| Transaction | Chrome | Firefox |
|---|---|---|
| Access ended | `0x6889eb9f658ee466b97efcfbca2a74c5ed97f9b88fb4f749cb6cb64e498bd445` | `0x8d94f6213924e6d787a96172843e7ac4a412fc31cd04aadebeb3a48282fd40d0` |
| Access for the disclosure contract | `0xa0f442b4bd7dcaf34d5891c66148558c3209e2f4ee77866e03ffe82c16c83b6b` | not needed again |
| Total disclosed | `0x48ade142f089c2ffe685cc8ac5a11188d9dc36a9f8f4c52a18df536624f56f7a` (number 15) | `0x008776df88f05ed178050a906d20538e15a1359e76613108aeb2913e0343dd4f` (number 16) |

B3 was clean on the first approach. The page never shows a saved amount there: it asks the relayer with a new signature.

## The contract

**It was not changed, and there is no version 3.** The audit found one critical and two high problems around totals. The contract cannot block any of them, so a new version would not help. Your stop condition was "a way to learn a single payment that the contract could block but does not". I read it as not met, and ADR-019 has the proof for each:

| | Why the contract cannot block it | What Heimdall does |
|---|---|---|
| A stranger sends an empty payment, so that a total of "2 payments" is the other one | A rule against zeros would let one unit through, from a sender who tells the auditor. Two tests show this | The holder's wallet reads the amounts first. Fewer than 2 above zero: refused |
| A delegate of the holder **for the disclosure contract** can read every payment in every total | The access list has no function that names an account's delegates | Page and command line look for such delegates and refuse. The scan lists the contract |
| A payment that is paid on has the same number under a new encrypted value, so two totals can be subtracted | Equal numbers look unrelated to everybody who cannot read them | Documented in SPEC and the threat model. Nobody can see it on the chain. The holder could find it by comparing amounts, which Heimdall does not do |

**Somebody who calls the contract without Heimdall gets none of these checks.** No outside audit has been made.

## The audit

Six agents looked for problems. They had not written the code and had not read the gate reports. Each finding came with a failing test. I checked every one before changing anything. The tests are now part of the project (`audit-*` in `cli/test` and `web/test`).

| Part | Critical | High | Medium | Low | Note | Rules that came out of it |
|---|---|---|---|---|---|---|
| C1 Contract | 1 | 2 | 2 | 2 | | ADR-019 |
| C2 Scanner | | 5 | 4 | 9 | | ADR-020 |
| C3 Fixes, totals, wallets | | 4 | 9 | 10 | | ADR-022 |
| C4 Page | | 3 | 10 | 6 | | ADR-023 |
| C5 Data job | 1 | 5 | 4 | 4 | | ADR-021 |
| C6 Dependencies | | | 1 | 3 | 3 | ADR-024 |

### Every finding

| # | Serious | Finding | Result |
|---|---|---|---|
| C1-1 | critical | An empty payment from a stranger makes a total show the other payment | Fixed in the page and the command line. Impossible in the contract |
| C1-2 | high | A delegate for the disclosure contract reads every payment in it. SPEC said that nobody can | Refused by the clients, SPEC corrected. Impossible in the contract |
| C1-3 | high | The same number under a new encrypted value lets two totals be subtracted | **Accepted,** documented: nobody can see it on the chain |
| C1-4 | medium | A stranger opens its own empty payment to the auditor, and every total of that period is refused or NOT COMPLETE | Fixed: such payments are left out and listed |
| C1-5 | medium | A delegation for a third contract with access is not seen by the contract | **Accepted,** documented: `disclosure check` finds and names it |
| C1-6 | low | An older deployment does not know the totals of the newer one | Fixed: the clients look at both |
| C1-7 | low | The contract does not compare the amounts with the named token | **Accepted:** `disclosure check` does. A next version could |
| C2-1 | high | One event from a stranger's contract stopped the hourly job and changed another holder's report | Fixed |
| C2-2 | high | An address with extra bits stopped the hourly job | Fixed |
| C2-3 | high | 15,000 events about the zero address took the page away from everybody who ever got a mint | Fixed |
| C2-4 | high | Observer events took time that grew with their square | Fixed |
| C2-5 | high | A payer could hide a holder's first payment, and its operator looked harmless | Fixed |
| C2-6 | medium | 27,000 grants pushed other treasuries off the site | Fixed |
| C2-7 | medium | The current balance could be the wrong value | Fixed. Compared with the chain: 3,478 of 3,478 |
| C2-8 | medium | A fake token with a known name counted as "can move your tokens" | Fixed: counted by token, with the address |
| C2-9 | medium | The auditor of a multisig was told that it had disclosed something | Fixed |
| C2-10 | low | After a token's upgrade the fix used an old function; a limited operator could be called unlimited | Fixed, both |
| C2-11 | low | An address flooded with fake payments was called "probably an app" | Fixed text. **What stays:** the page has no room for it, the command line does |
| C2-12 | low | What only a token's event claims was told as a fact | Fixed |
| C2-13 | low | A token's delegation for one contract was called access to every holder's amounts | Fixed |
| C2-14 | low | Access from before an operator's permission was explained by it | Fixed |
| C2-15 | low | An operator event that does not decode was not mentioned | Fixed |
| C2-16 | low | A public value that reached the holder later could be older without a warning | Fixed |
| C2-17 | low | The limits of a PASS did not name copies of a value made by a contract | Fixed text, and in the threat model |
| C2-18 | low | A plan for many findings took too long | Fixed |
| C3-1 | high | "No other way in" came from the reading before the fix | Fixed: a new reading |
| C3-2 | high | A sped-up total was reported as "Nothing was disclosed" | Fixed: the page looks for the contract's events |
| C3-3 | high | The command line did not see totals on the first contract | Fixed |
| C3-4 | medium | A permission that was given again was still shown as ended | Fixed |
| C3-5 | medium | A provider that had supplied the newest events could confirm the end | Fixed |
| C3-6 | medium | A transaction that was already seen could be called replaced | Fixed |
| C3-7 | medium | `--allow-known-payments` let wrong totals through as well | Fixed: known payments only |
| C3-8 | medium | Two readable balances give away the payment between them | Fixed: counts as known |
| C3-9 | medium | A hostile token could put a value that is not its own into a total | Fixed |
| C3-10 | medium | The number of a finding had 32 bits, and two could be equal | Fixed: 128 bits |
| C3-11 | medium | The command line made totals without asking a second provider | Fixed |
| C3-12 | medium | A waiting transaction in the browser's storage was trusted | Fixed |
| C3-13 to 22 | low | Ten smaller ones: texts that did not name the contract, a double click, "not found" taken for "still there", an unknown block, a dropped transaction, a result not compared with the request, an empty auditor, waiting for part 1, a copied wallet name, characters in a label | Fixed, all ten |
| C3-23 | high | Found by me while checking: the command line ignored delegates whose permission begins later | Fixed |
| C4-1 | high | A provider could answer with events that nobody had asked for, and cause a false COMPLETE | Fixed |
| C4-2 | high | An old list of totals was taken for a current one | Fixed |
| C4-3 | high | A block from the future made permissions look over | Fixed: at most 2 minutes ahead |
| C4-4 | medium | The verdict of one total could appear for another | Fixed |
| C4-5 | medium | One provider alone decided about block times | Fixed: two |
| C4-6 | medium | The provider that reported a transaction also confirmed the end | Fixed |
| C4-7 | medium | Zama's token list came from one provider | Fixed: two |
| C4-8 | medium | One provider decided about the decimals of new tokens | Fixed: two |
| C4-9 | medium | A token with a known name was not told apart where people decide | Fixed: address next to the name |
| C4-10 | medium | With unknown decimals, an amount could be read a million times too large | Fixed: "of the smallest unit" |
| C4-11 | medium | An amount could be shown with another token | Fixed |
| C4-12 | medium | A file for other addresses looked like "no history" | Fixed: each file says where it belongs |
| C4-13 | medium | Another site could show the page in a frame | Fixed: only a link appears there |
| C4-14 to 19 | low | Six smaller ones: repeated row numbers, text of a link in the header, a provider's text as our own, a blank page for a broken link, the relayer's refusal blamed on the SDK, fixed names of the collectors | Fixed, all six |
| C5-1 | critical | One transaction by a stranger stopped the hourly job for good | Fixed |
| C5-2 | high | Cheap look-alike events used up time, files or space | Fixed |
| C5-3 | high | A bad published copy could add and remove events | Fixed: the repository decides about its own blocks |
| C5-4 | high | One provider alone could publish a false time | Fixed |
| C5-5 | high | A commit with failing tests was published within the hour | Fixed: tests in every run |
| C5-6 | high | Some tokens were never recognised, so the page missed new operators on them | Fixed |
| C5-7 | medium | An event missed once was never found | Fixed: each run asks for an older part again |
| C5-8 | medium | A provider that stood still looked like a quiet hour | Fixed |
| C5-9 | medium | Without Sentio there was no job | Fixed: any one of the three can be missing |
| C5-10 | medium | A provider that never answered used up the whole run | Fixed: 20 seconds |
| C5-11 to 14 | low | Four smaller ones: a provider some blocks behind, `--to` with blocks that are not final, a false warning after a quiet day, forms of URLs that the search for keys missed | Fixed, all four |
| C6-1 | medium | The page did not ship the licences of the packages in it | Fixed: `licenses.md` |
| C6-2 to 4 | low | An unused example contract, `tsx` only as a development package, no `npm audit` in the workflow | Fixed, all three |
| C6-5 | note | 84% of the code that the page may load is Zama's encryption, which it never uses | **Accepted:** browsers do not load it, and the SDK has no build without it |
| C6-6 | note | The OpenZeppelin contracts were made for an older version of Zama's library | **Accepted:** only the newer one knows chain 97, and all contract tests run with it |
| C6-7 | note | `npm ci --ignore-scripts` must be enough | Checked in the clean clone: it is |

**Also accepted:** two providers that lie together can deceive the page for the time since the last hourly job. A payer who shares a value can make itself or others appear for review: they really have access. A token that lies about its own balance makes `verify` fail, and is named. If thirdweb is used up and Sentio leaves out the first event ever of a new contract, nobody notices in that hour. The page does not look again after a reorganisation of the chain.

### What we looked for and did not find

- **Contract:** reentrancy (it calls neither the token nor the auditor), a way to add, close or cancel for somebody else, a readable sum on the way, a reopened total, wrong types, made-up values, a repeated or nested total, a front-run number, a stranger who marks the holder's amounts as used, delegatecall from outside.
- **Scanner:** a difference between a holder's file and the whole history in 4,000 random worlds, errors in the second of expiry, a wildcard that is missed, a fake token that makes a reader look expected, a copy of our contract that is trusted.
- **Fixes and wallets:** a call to a wrong address or function, a wrong chain or account that gets through, a call that changes when the account is switched while the wallet is open, a send from SHOWCASE or a reserved wallet.
- **Page:** code from links, labels or symbols, an outside script, a decrypted amount in storage, address, title or console, a link that opens another contract.
- **Data job:** a way for a pull request to run anything or publish, text of a commit that reaches a shell, too many rights, a secret, an action that is not pinned, two runs at once.
- **Dependencies:** a known problem in any of the 152 packages (`npm audit` 0, OSV 0).

## Part D: truth in every text

- **README:** new. Live link, picture, 3 results and a quick start on top.
- **Threat model:** `docs/THREAT_MODEL.md`. It says plainly that nothing here had an outside audit.
- **Gate reports 3, 4 and 5** have a "Corrections" section. The reports themselves are unchanged.
- **The page:** five sentences were too strong and are corrected. The most important: when you read an amount, Zama's relayer sees which wallet asks for which value, and a delegate of the holder or the auditor can read a total too.
- **Source of the contract:** verified on Sourcify without a key, [here](https://repo.sourcify.dev/97/0x1AA5AF7Cf5B5f083d06FeE35f062571f86F26b88). The build of this repository is byte for byte the code on the chain.
- **Statistics,** testnet, 1,573 wallets: an account that needs review can read a transfer or balance of 240 (15.3%), **excluding likely payers**. 416 (26.4%) have an active operator, 119 (7.6%) one with no end date, 12 (0.8%) an active delegate.

### `verify` and scan hashes, history up to block 150,032,891

The same scan hash from the command line, the page in Chrome, the page in Firefox and the clean clone.

| Address | Scan hash | `verify` | Pairs | Never granted | Independent checkpoints | Access events compared |
|---|---|---|---|---|---|---|
| SHOWCASE (seeded demo) | `0x325e2cff7487ac1752f73a305a68f31b4520ea38faaa71ee4f1aab31304e23a6` | PASS, 0 mismatches | 1,550 | 1,480 | 13 of 13 | 207,525 |
| RECORDING_1 (seeded demo) | `0xa0bcac5e3a9064a233ab7ca97616e29b028bf8a31154c9531c3bd1b54a0cee62` | PASS, 0 mismatches | 2,752 | 2,633 | 13 of 13 | 207,525 |
| RECORDING_2 (seeded demo, untouched) | `0x08eefdc59bb1ad4abf19827f5cf8460ac1aaf5a4d2798f5e2c2f6660aed0b34a` | PASS, 0 mismatches | 1,922 | 1,837 | 13 of 13 | 207,525 |
| `0x143be82d…` | `0x5697de8887d24fb31dd97eb3f8727881d4ca50464446cec67396fc75b1f53f01` | PASS, 0 mismatches | 835,486 | 829,507 | 5 of 13 | 207,525 |
| `0x45f1445c…` | `0x3406df856fdee691d50e5c7d89040e68bcc9c1f7197379dcc87d3375c3353b79` | PASS, 0 mismatches | 18,612 | 17,949 | 13 of 13 | 207,525 |
| `0xdcc2680d…` | `0x145773120cf879384c544e522b1ff54de8ca9d79ac3078617a5757aae33b3408` | PASS, 0 mismatches | 2,214 | 2,128 | 2 of 13 | 207,525 |
| `0xe503ee57…` | `0x0defb55d0bc1b61f14498fdc4758ba59e10fbeb649867778845bf81df8533cb5` | PASS, 0 mismatches | 37,595 | 36,494 | 2 of 13 | 207,945 |
| `0xf2fa17aa…` | `0xff545c3edb2bee5a75f6f69fb987d267212e2a1879a87667e46cafd2889dc9b5` | PASS, 0 mismatches | 60,844 | 59,334 | 13 of 13 | 207,525 |
| Statistics, 1,573 wallets | `0xcdacad8b32b719fd8eec370c3cb97c590f5ecac2a4f8010a488f27634d71fea8` | | | | | |

Three addresses had few independent checkpoints: the free requests of thirdweb and Sentio were used up. The rest of their checkpoints were answered by our own two endpoints, one of which built the history.

**Tampering, live:** one event dropped, altered, doubled or moved in memory. 8 of 8 runs say FAIL and name the event (`reports/tamper-*.json`).

**The whole history** (224,758 events) was compared with a provider that did not build it: 0 different (`data/confirmed.json`).

## Part E: what the clean clone found

The clone was made on another path, in a folder whose name has a space. It found three mistakes that this computer's own folder had hidden. All are fixed and have a test:

1. **The page could not be built in a folder with a space in its name.** Two settings used the address of a file instead of its path (`pure.test.ts`).
2. **A new test treasury made `npm test` fail** until the history was brought up to date, and so did a permission that you end on it. Everybody who follows the README would have met this. Now `seed check` says what to do, and used treasuries are checked as they were made (`seed.test.ts`).
3. **The search for keys raised a false alarm** for the link to our contract on Sourcify, and for two invented links in a test. The rule is now more exact, and still finds a token next to an address (`build-check.test.ts`). **No secret was found** in any version of any file.

**Real transactions from the clean clone,** on RECORDING_7, `0x10EC3C01A1A874453d61B0612A0E07d0160D7fFb`, made there with `seed make recording` in 88 s:

| Command | Transaction | Result |
|---|---|---|
| `fix apply` | `0x6e98a92066222c21c3e7b15735e1a05d22376aaf6b0c506129ae5674d2e18b4e` | Ended, confirmed by Sentio after 3.4 s |
| `disclosure create`, 1 of 2 | `0xe1675a039f529c2e66963e532e6c4aa593f9af7da237a9d63c2b843a2cd2ccf0` | Access for the contract |
| `disclosure create`, 2 of 2 | `0x4ae523f971a7fa5c8cb3dbdfde8aab70852d49a13febf5100a0edd3ef2e09cba` | Total number 17, 5 payments |

## Test results

```
npm ci --ignore-scripts   found 0 vulnerabilities
npm run lint              exit 0
npm test                  Test Files  44 passed (44)
                               Tests  528 passed (528)
forge test                Ran 10 test suites in 26.12s (147.46s CPU time): 96 tests passed, 0 failed, 0 skipped (96 total tests)
npm run test:web          Test Files  15 passed | 1 skipped (16)
                               Tests  250 passed | 72 skipped (322)
site check                4134 files, leaks [], licences true
page = command line       chrome: 8 of 8 the same, firefox: 8 of 8 the same
history-secrets           every version of every file, 138675 possible keys, leaks []
```

All of it ran in the clean clone, except the last line. `npm run test:web` tests in Chrome and Firefox. The 72 skipped tests are screenshots, which are taken only in Chrome. The page also gave the command line's verdict for all 16 totals on the contract, in both browsers.

## What you must do

1. **Push.** Everything of phase 6 is in local `main`:
   ```bash
   git push origin main
   ```
   The workflow "Web app" starts by itself. Wait until it is green: [Actions](https://github.com/Monarchy712/Heimdall/actions).
2. **Look for scheduled runs** in the same list. They are planned for minute 17 of every hour. If there is none two hours after your push, open "Web app", then "Run workflow". That needs your sign-in.
3. **MetaMask:** `docs/MANUAL_TEST.md`, 14 steps, after the push. Paste what you see.
4. **BscScan:** open [the contract's page](https://testnet.bscscan.com/address/0x1aa5af7cf5b5f083d06fee35f062571f86f26b88#code) and look for a green check at "Contract". Without it, Sourcify is enough.
5. **Tell me that you have pushed.** Then I test the real site in both browsers and follow three scheduled runs.
6. **Only if you like: another endpoint for `RPC_BSC_TESTNET`.** On the night of 22 Dec it failed `rpc probe` three times ("pruned history unavailable", exit 3), because its company sometimes answers from a machine without old blocks. Nothing wrong came out of it: `verify` asked again and said PASS, but it took 400 s instead of 71 s, and `tape confirm` took about 12 minutes instead of 3. A different company would make the recording of the video safer.

## Known limits

The full lists are in `docs/SPEC.md` ("What it cannot do") and `docs/THREAT_MODEL.md`. The ones that matter most for the video:

- Ending access does not make anyone forget.
- An auditor who knows all payments but one learns the last one.
- The size limits were tested with a simulated history. If traffic grows much faster than on the last day, the job warns 14 days ahead.
- Free providers limit requests. One page takes about 3 seconds. If you open several within 10 seconds, PublicNode makes the next ones wait 12 seconds, or up to 40 seconds while thirdweb is used up. Keep that in mind for the video. While thirdweb or Sentio are used up, `verify` still says PASS with fewer independent checkpoints, and says how many.

## Plan for P7

1. **After your push:** B1 on the real site in both browsers with a new treasury, load times, and three scheduled runs. Then your MetaMask results.
2. **Demo script, 3 minutes:** the problem (20 s), the demo treasury (40 s), end an access live on RECORDING_2 and show both refusals (60 s), a total for the auditor and the refused payment (40 s), how it is proven and what it cannot do (20 s).
3. **Video:** recorded on the real site, one practice run first on another treasury.
4. **X thread:** one picture and one number per post, always with "testnet" and "excluding likely payers".
5. **HackQuest form:** texts for every field, links, and the table "what stays encrypted, who can decrypt".
6. **Only bug fixes** in the code after `v1.0.0-rc1`.

## Correction, 23 Dec 2026

The report says that GitHub had started no scheduled run. That was true when it was written (last look: 22 Dec, 22:52 UTC). **At 23:48 UTC a scheduled run did start, and it failed:** run [51201462760](https://github.com/Monarchy712/Heimdall/actions/runs/51201462760), commit `df047d6`, exit code 2 after 278 s in "Extend, confirm and cut the history". Nothing was published, and the old site stayed.

- **Cause: LIKELY** that a provider did not answer, **UNKNOWN** which one. The log needs a sign-in. In a replay of that commit, one missing provider (Sentio) was enough for exit code 2.
- It was the only one of 7 planned runs (19:17 to 01:17 UTC) that started, 31 minutes late.
- "Runs every hour" was therefore wrong as a fact. The page and the README now say "planned".
- What changed: ADR-025. It is not proven that this would have saved that run.

## Correction, 24 Dec 2026

"What we looked for and did not find" names "a fake token that makes a reader look expected". The second audit found one: a contract could call a balance a payment or a limit, and the account that reads it left the review list. No account in the saved history was hidden this way: all 2,458 reports are the same before and after the correction (ADR-026, point 1).
