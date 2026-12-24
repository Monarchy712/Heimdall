# GATE 5 report

> **Corrected on 23 Dec 2026.** Some statements below were wrong or are out of date. See "Corrections" at the end.

22 Dec 2026, chain 97, saved history up to block 149,997,019. **Decision: GO for everything that can be tested without your push and your wallet.** Three things are not proven yet; they are listed next.

| GO condition | Result |
|---|---|
| A1 and A2 are fixed, with tests and the number of real wallets changed | **Yes.** See Part A |
| The page gives the same scan hash as the command line for the 8 known addresses at the same block | **Yes,** 8 of 8, in Chrome and in Firefox (`web/test/same.ts`) |
| The live flow works in a real browser engine | **Yes,** in Chrome 159 and Firefox: the delegate reads, the holder ends the access, the delegate is refused, the overview changes without a reload |
| A total is disclosed and read through the auditor's page, and a single payment is refused | **Yes,** in both browsers. For all 14 disclosures on the chain, the page and the command line give the same verdict |
| Every error in C1 and D1 has a passing test and a clear message | **Yes.** 53 browser tests in each browser |
| The data job runs from start to finish locally, and refuses tampered data | **Yes.** Three full runs, two of them without thirdweb. A copy with one event removed, and all hashes made to fit, was refused, and nothing was written |
| No secret in the build or in the full git history | **Yes.** 883 stored files in 48 commits, 131,361 numbers that could be a key, 29 secrets looked for: nothing. The build: 4,019 files, nothing |
| No screen claims more than was checked | **Yes, after five corrections in this phase.** See "Where the page said too much" |

## NOT YET PROVEN: needs you

1. **The public site.** Nothing is pushed, and `https://monarchy712.github.io/Heimdall/` answers 404.
2. **The scheduled job on GitHub.** The same commands run on this computer. On GitHub they have never run.
3. **MetaMask.** All wallet tests use a stand-in wallet that signs with test keys. `docs/MANUAL_TEST.md` has the 15 steps.

## Part A: corrections

| | What was wrong | Fix | Test | Real wallets that changed |
|---|---|---|---|---|
| A1 | A permission given before the first payment was only counted, not shown. The wallet was told "no confidential token history" and "nothing to fix" | Its own line, "Can move any cUSDCMock you receive later", with a fix. Counted apart from operators that can move tokens today. The same for an observer | `exposure.test.ts`, `fix.test.ts`, `verdict.test.ts` | 55 of 2,011 now see an operator that was hidden: 37 had one that can move tokens today, 19 an early one, 1 both. 19 had been told that they had no history. The number of accounts to review changed for 22. No wallet had an early observer |
| A2 | A value given to somebody else before the snapshot, and to the holder after it, looked new | A value counts as new only if its own transaction made it. Otherwise the page says that earlier readers appear after the next refresh, and never "only you" | `fresh.test.ts` | Over 24 hours, 71 of 290 wallets get the warning, for 312 of 5,468 values. One wallet really had 2 older values. No review count was wrong. After one hour, which is the normal case: 32 wallets, 0 wrong counts |

ADR-012 now says that `verify` covers these permissions too: `verify` asks the chain about each of them.

## The screens

Pictures: `reports/screens/<name>-light.png`, `-dark.png`, `-phone.png` and `-phone-dark.png`.

| Screen | What it does | Picture name |
|---|---|---|
| Start | One sentence about the product, then an address, a wallet, the demo treasury, or practice | `start` |
| Overview | "2 permissions you can end now", then who can move tokens, who can read new payments, who can read only past amounts | `overview`, `overview-nothing-left`, `overview-stale` |
| Finding and fix | What the account can do, why, the proving transaction, what helps, and one button | `finding`, `fix-waiting`, `fix-ended`, `fix-rejected` |
| Payments | Date, direction, other side, token, "encrypted", and "Read amount". A refusal says who refused | `payments`, `payments-refused` |
| Disclose a total | Auditor, token, period, public label, two confirmations. Refuses payments that the auditor may know | `disclose`, `disclose-refused`, `disclose-done` |
| The auditor's page | COMPLETE or what is missing, then "Read total" | `total`, `total-missing`, `total-unknown-contract` |
| Practice | The visitor gives a harmless permission for one hour, finds it, and ends it | `practice` |
| About this data | Where the data comes from, what was checked and what was not, and what stays encrypted | `data` |

From the live flow: `live-ended`, `live-refused`, `live-total-refused`, `live-total-read` and `live-payment-refused`, each with `-chrome.png` and `-firefox.png`.

## The live flow

RECORDING_4, `0xd38ee48Ea1921f1F71fc8F85B46cEb6f0E67448D`, a new treasury that the saved history did not know. Everything is in `reports/p5-live.json`.

| Step | Chrome | Firefox |
|---|---|---|
| The page checks the treasury | 3.5 s | 5.4 s |
| The delegate reads one payment, the right amount | 7.4 s | 8.7 s |
| The holder ends the access: click to independent confirmation | 5.0 s | 6.8 s |
| The delegate is refused on another payment, by the SDK's check of the ACL | 0.5 s | 0.6 s |
| The overview changes without a reload | 5 to 4 permissions, 0.1 s | 6 to 5 permissions, under 0.1 s |
| A total for an auditor who knows one payment is refused, and the period since then is offered | 1.8 s | 2.7 s |
| The holder discloses that total | 5.5 s | 9.1 s |
| The auditor opens the link, sees COMPLETE and reads the right total | 11.6 s | 11.9 s |
| The auditor is refused on a single payment | 0.5 s | 0.9 s |
| **All** | **36 s** | **47 s** |

| Transaction | Chrome | Firefox |
|---|---|---|
| Payment that the delegate read | `0x6cac9a346600d9b59b1b6d1a4b7db5e898b6181fc506a7050ff9885cb93697cb` | the same |
| Access ended | `0xe999b44e21ca485c5b9e0b5720e6c98b6eeb2dff6c8ca2e459e003f5687df1be` | `0x51352c62e4ecf8eea0bfd62c7cf848131f13609aa8fbf335f58b262db0454460` |
| Payment refused to the delegate | `0x1371abe6d0108e16088a945c7f00a5e14bf3ce561d3a198e0794e1ef2fc02a0d` | the same |
| Access for the disclosure contract | not needed again | `0x50a6d41b91db71d31a58704bf977e6f3dba98ff05d59397997db7ea53a378f99` |
| Total disclosed | `0x38eabfe5930568303a8f41e8220908f3d75570b0bf6271d58bb858b9b741de19` (number 14) | `0x00efeaebe11abae51c02b564821168f3b2aec87cee0a0f6c241e6464da8bae95` (number 13) |
| Payment refused to the auditor | `0xee87b9b7c1fc4d91be199af47495dc55e922e19b50020d416592e08f5fc7bace` | the same |

The two browsers use different delegates and auditors. The same flow had passed on RECORDING_3 before. RECORDING_2 and SHOWCASE are untouched.

## Load time, size and age of the data

- **Size:** the first screen loads 152 kB compressed. The decryption library follows only at the first "Read amount".
- **Time:** on this computer, a treasury appears from the saved history in 0.1 to 0.3 s. Over the internet, 152 kB and one small file come on top; not measured yet. The newest events and the check with the chain took 3.5 s in Chrome and 5.4 s in Firefox.
- **Age:** the job runs every hour, and the page then adds the newest events itself. The page always shows its last block and that block's age.
- **One provider fails:** the next one is asked. Events: PublicNode, then thirdweb. Checks: BNB Chain's public node, Sentio, PublicNode.
- **All fail:** the saved state with its date, "This is not up to date", and every fix is switched off.
- **Many visits within seconds:** PublicNode starts to throttle. A page then took 10 to 39 s instead of 3 s, with the same result.

## What the page checks, and what it does not

**It checks:** each finding against the chain, through a provider that did not supply the events; that the provider returns the last events we already know; that the newest balance in the history is the one that the token has now; before a fix, that the permission exists; after it, that somebody independent says it is over.

**It does not check:** that no event is missing, that accounts it did not find have no access, and what anybody has already decrypted. The screen "About this data" says so and gives the `verify` command. The page never shows PASS.

**Where the page said too much, corrected in this phase**
1. A permission that expired between two questions was called a contradiction of the chain. Found in the live run.
2. After two fixes in a row, the first one could come back on the screen. Found by reading the code.
3. "Up to block X" counted the block of your own transaction, although the blocks before it had not been read.
4. "Nothing for you to end" stood there while the newest events were still loading. Now: "Nothing found so far, in the saved history".
5. "There is no such total" when the newest events could not be read. Now: "We cannot find this total right now".

## The data job in plain English

Every hour, GitHub starts a computer that does five things:
1. It downloads the history that the site shows now, and compares it with the one in the repository.
2. It collects the new events from one provider.
3. It asks two other providers for the same events. One difference, and it stops.
4. It cuts one small file per address, and checks a sample against the whole history.
5. It searches everything for keys, then publishes.

If any step fails, the old site stays online. The job needs no key and no secret.

| Run on 22 Dec 2026 | New events | Time | Result |
|---|---|---|---|
| From the repository, as GitHub does it first | 1,359 | 151 s | published |
| From the repository, while thirdweb refused us | 4,896 | 108 s | published. Same fingerprint as our archive node for all 214,599 events |
| From its own published copy, still without thirdweb | 279 | 61 s | published |
| From a copy with one event removed | | | refused, exit 2, 0 files written |

**Found by these runs, and fixed:**
- thirdweb allows only so many requests a day. When ours were used up, it said "come back in 22,891 seconds", and the library waited: the job stood still, without a word. Now a provider that asks for more than 15 seconds counts as unavailable, on the page too.
- Without thirdweb the job could not collect anything. Now Sentio collects and PublicNode confirms (ADR-011, with the one case that this cannot see).
- The first run had to read the list of disclosures from the contract's first block. Now `tape update` saves that list, and two providers must agree on it.

## Test results

```
npm run lint                                   exit 0
npm test                                       Tests  376 passed (376), 32 files
browser tests, Chrome                          Tests  53 passed (53)
browser tests, Firefox                         Tests  53 passed (53)
pictures and their checks                      Tests  72 passed (72)
forge test                                     91 tests passed, 0 failed, 0 skipped (91 total tests)
```

Fresh clone: `npm ci`, lint, tests (371 passed, 5 skipped because they need the Foundry build), the web build, the data without an update, and the same scan hashes for SHOWCASE and `0x45f1445C…`.

**Verify,** at block 149,997,019: PASS with 0 mismatches for 5 of 5 real holders, 12 of 12 checkpoints independent each. The largest, `0x143be82d…`, compared 835,486 pairs. The reports of SHOWCASE, RECORDING_1 and RECORDING_2 are from GATE 4.

**Scan hashes** at block 149,997,019, the same from the command line and from the page:

| Address | Report hash |
|---|---|
| `0x143BE82DA60Efc434484900FcDF9ff78fCb5a280` | `0x2548ecae3799f2e2eae578a599b606175c95f81347a683f4a9f8de1dd9b58e8b` |
| `0x45f1445C0e6359f1b3d9FcDb1175a03baF78Ed7d` | `0x30ad8c4e8c3e6e9b7f79ed1fb7381b0b5118d750d2ff50d73c3b0e3a8c83cd2b` |
| `0xdcc2680deE7239F2e00F7c3CB0394961aAF772DD` | `0xc18837f22f129da56e3dc87b693264b075f06a1cbf8ec2b1e098ee519a9ea5db` |
| `0xE503eE5706e19095FaA03E713637Aa7F701760eA` | `0xe23250c7bd18d2b3b126535a9c50e44608102959c43c05a793752450567e7870` |
| `0xf2fa17aAbA2a45Dc1184Bf212c7AA3b923f36bC9` | `0x0887a252c9b1c35cbc9fa89c87126d65e9920838d62bcbe319178507831840d8` |
| RECORDING_1 `0xcA7fAac5727a6c5D92ED7cd40D4c7d3B469eFDd1` | `0x8d6e629ccde4a8a263cbdd27be162ec28b1a1be39e904362379be9528ae8339c` |
| RECORDING_2 `0x9F0620fEd21e57060FA2C3a7a41E5D8bBb6153B0` | `0xdaa5051b72f85bf4794fd7aebb1c13375927d3bf456c0f3c17b835d185e673fd` |
| SHOWCASE `0xb00C0F7a9CeeF24c0BaCE8F1c13b472daB59aCe9` | `0x3befcf743bf9244ac8f67af43b848c04f2ceb1dc5ff594aa6a7d4de8c9ae42fc` |
| statistics, 1,509 wallets | `0xb2b60bc03da75b705874f57dbadf46e6dd4fbaac28a528e958e0cf6c5080af6c` |

The statistics moved a little with the longer history: 397 of 1,509 wallets (26.3%) have an active operator, and 115 (7.6%) one without expiry. In 235 (15.6%), an account that is not a likely payer can read a transfer or balance. That is the number to publish.

## What you must do now

1. **Bring the saved history up to date.** Skip this if you push within a day. Otherwise the first run on GitHub takes much longer:
   ```bash
   npm run heimdall -- tape update
   ```
   ```bash
   git commit -m "History update" data
   ```
2. **GitHub, in the browser:** open the repository, then Settings, Pages, "Build and deployment", Source: **GitHub Actions**. No secret is needed.
3. **Push:**
   ```bash
   git push origin main
   ```
   The workflow "Web app" starts by itself.
4. **MetaMask:** `docs/MANUAL_TEST.md`, 15 steps, in a separate browser profile.

## Deviations from your prompt

- **B2, "a second provider":** two others confirm, because no keyless provider serves both kinds of events well.
- **D2, "one click":** before the wallet opens, the page asks the chain again. If the permission is already over, nothing is sent.
- **E3, two confirmations:** the second one, for the disclosure contract's access, is skipped if it is already there.
- **F, practice:** built, since it was little work. The permission goes to an address made from a sentence, and ends by itself after an hour.
- **Two extra treasuries:** RECORDING_3 and RECORDING_4, because the live flow uses up a treasury.

## Known limits

- An operator or observer on a token contract that never had a single event appears only after the next hourly job.
- Events since the last job come from one provider. The page says so.
- PublicNode sometimes serves only the last 2.5 to 3.5 hours. If the job was silent for longer, the page falls back to thirdweb, which can take a minute. If thirdweb has no free requests left either, the page says that it is not up to date, and switches the fixes off.
- GitHub's computers share their addresses with other people, so thirdweb and PublicNode may refuse them more often than us. Only your first runs can show that.
- GitHub can start scheduled jobs late, and stops them after 60 days without activity in the repository.
- Three contracts with more than 15,000 events have no file. The page names the command instead.
- The page puts at most 100 payments into one total.
- The copied call for a multisig was not tested with any multisig product, and the page says so.
- The relayer's own refusal was seen live in P4. In the browser tests it comes from a recorded answer, because the SDK's check refuses first.
- The browser tests run on this computer, not in GitHub's job.

## Plan for P6, the audit

1. After your push: the public site in both browsers, and three scheduled runs in a row.
2. Your MetaMask results, and fixes.
3. Read all code for errors, the contract first, then the guards of the fixes, then every text on the page.
4. Attack the page: links, symbols and labels with code in them, providers that lie.
5. Check every number and claim in the documents against its source.
6. A clean clone on another path, with every command of the README.
7. FEATURE FREEZE.

## Corrections (23 Dec 2026, P6)

The report above is unchanged. The review of phase 5 and the audit of phase 6 found these statements wrong:

1. **"No screen claims more than was checked: Yes."** It was not so.
   - COMPLETE could be shown although a provider had left out a payment, because one provider was enough (P6-A2).
   - A total in a fake token got a green COMPLETE (P6-A3).
   - Some texts named the wrong one who had refused or confirmed (P6-A4).
   - A direct link into the demo treasury did not say that it is a demo (P6-A5).
   - The audit of the page found 19 more problems, three of them serious: events that nobody had asked for were accepted, an old list of totals could be taken for a new one, and a block from the future made permissions look over (ADR-023).
2. **"For all 14 disclosures, the page and the command line give the same verdict."** True, but both could be wrong in the same way, see 1.
3. **Size.** At that time, the published site would have passed the limit of GitHub Pages in January. See P6-A1 and `reports/p6-size.json`.
4. **"It asks two other providers for the same events. One difference, and it stops."** Since ADR-021, an event that only the published copy lost comes back from the repository, one provider may be missing, and one that is a few blocks behind is not a contradiction. An invented event still stops the job.
5. **"The relayer's own refusal comes from a recorded answer in the browser tests."** It was seen live in the page in phase 6, in Chrome and Firefox (`reports/p6-live.json`).
6. **The statistics.** "235 (15.6%) is the number to publish" is out of date. It is 240 of 1,573 wallets, 15.3% (testnet, excluding likely payers), at block 150,032,891.
7. **"The job runs every hour"** and "Every hour, GitHub starts a computer". It is planned twice an hour, but GitHub started 3 of the first 45 planned runs (`docs/reports/P7_SITE.md`).
8. **The pictures of that time** show older sentences, for example "the chain agrees". The page now names the provider that confirmed.
