# P7 drafts, 23 Dec 2026

1. **Pushed: no.** `origin/main` is still `df047d6` (last look: 02:31 UTC). Part D was not possible.
2. **Live site: not healthy.** At 02:23 UTC the demo said "This is not up to date", from this computer too. Its data is from 22 Dec, 18:37 UTC. From about 23 Dec, 22:10 UTC (24 Dec, 03:40 IST) the gap is too long for the page, and it says so always, until a run publishes new data.
3. **Drafts: ready** in `docs/submission/`, checked by an agent that did not write them.

## The failed run

Run [51201462760](https://github.com/Monarchy712/Heimdall/actions/runs/51201462760), commit `df047d6`, 278 s in "Extend, confirm and cut the history", exit code 2. Its only public message is "Process completed with exit code 2". The log needs a sign-in.

**Cause: LIKELY a provider that did not answer or refused. Which one: UNKNOWN.** Evidence: the run before it had already gone on without thirdweb (the published `index.json` names Sentio as the builder), and one missing provider was enough for exit code 2 in the replay.

In `df047d6` this step ends with 2 if: a provider error or refusal reaches the last set of providers; the published site answers with an error or lacks a file; a hash is wrong; the published history differs from the repository's; two providers name different events, blocks, contracts or token names; a range has a gap; the events are not a possible history; the files read back differ; or the disk fails. Missing old blocks give 3, wrong use gives 1.

Replayed with recorded events and providers that fail on purpose:

| Case | `df047d6` | now |
|---|---|---|
| nothing fails | 0, 61 s | 0, 23 s |
| thirdweb used up | 0, 97 s | 0, 89 s ¹ |
| thirdweb used up, PublicNode limited | 0, 198 s (252 refused) | 0, 93 s ¹ (0 refused) |
| thirdweb used up, PublicNode almost closed | 0, 625 s (1,179 refused) | 0, 63 s |
| **thirdweb used up, PublicNode without old blocks** | **3, 15 s** | 3 before the fix, **0, 107 s** after it |
| PublicNode without old blocks | 0, 64 s | 0, 85 s ¹ |
| PublicNode refuses everything · is down | 0, 66 s · 0, 290 s | 0, 162 s · 0, 212 s |
| **Sentio down** · **never answers** | **2, 14 s** · **2, 617 s** | 0, 88 s ¹ · 0, 187 s |
| Sentio down, PublicNode without old blocks | not run | 0, 107 s |

¹ measured before OnFinality was added. The same cases pass in `cli/test/audit-job.test.ts`.

**What changed** (ADR-025): OnFinality confirms if thirdweb or Sentio is missing, and is the page's last source of new events. No check became weaker: two providers must still name the same events. If thirdweb is used up **and** Sentio is down, the job still stops, now with a clear reason. It is not proven that this would have saved that run.

**Proven with the real providers, on this computer.** The job, with thirdweb really used up: exit code 0 after 66 s, 4,072 events confirmed by PublicNode and OnFinality. The page: at 02:23 UTC the public page gave up after 24 s (PublicNode: no old blocks, thirdweb: too busy). One minute later the new version, on this computer, met the same two faults and confirmed all 11 findings after 27 s and 26 s.

## Tasks

| Task | Result | Evidence |
|---|---|---|
| A1–A5 | done, one real gap found and closed | table above, `cli/test/audit-job.test.ts` 2d |
| A6 Reason of a failure is public | done | `cli/lib/annotate.ts`, `cli/test/annotate.test.ts` |
| A7 Schedule | 1 of 8 planned runs started by 02:24 UTC, 31 minutes late. Now planned at minutes 17 and 47. One run asks Sentio 111 to 745 questions, PublicNode 12 to 41, thirdweb 2 to 454, OnFinality 0 to 70 of its 300 a day. Two runs an hour fit; if one is used up, the next one is asked | ledger, P and Q |
| A8 Flaky tests | none: 5 of 5 runs green, 543 tests each | below |
| A9 Correction | done | end of `docs/reports/GATE6.md` |
| B Money in two totals | the sentence is shown before any signature, page and command line | ADR-019 point 5, `web/test/pay.web.ts`, `cli/test/audit-create.test.ts` |
| C1 Video | 322 spoken words, 2:45. All 19 steps worked at the first try, 60 s of waiting in total, 4 signatures, 3 transactions, 4 account changes | `docs/submission/DEMO.md`, `reports/p7-rehearsal.json` |
| C2 X thread | 8 posts, longest 270 characters, 4 pictures | `node docs/submission/count.mjs` |
| C3 Form | done, two links stay [TO ADD] | `docs/submission/HACKQUEST.md`, `CLAIMS.md` |
| C4 Claims attacked | 27 points, 3 of them serious. All corrected | below |
| D Real site | not possible without the push | |

Also corrected: the page said that a job runs "every hour" (4 places), and the job warned that the site is nearly full when only the providers were slow.

**What the agent found (C4).** Serious: the video script lacked a click (the form starts with demoEUR, not cUSDCMock); "no payment was left out" contradicted the screen; "every new payment" is true for one token only. Others: a picture was not of the demo treasury; the right to move tokens is not in the access list; "no wallet shows it" is only what we found; Zama's relayer does see who asks; the contract itself does not refuse empty payments; the live flow ran on this computer; 3 of the 8 addresses are our demos; one source named the wrong ADR; the guide told you to delete the browser profile that the video needs. It also found the same errors in the page's own table: burned amounts are not always public, and the token contract can read an operator's limit. Fixed in `web/app/screens/data.tsx`.

```
npm test, 5 times     Tests 543 passed (543), exit 0, 5 of 5 (21 to 23 s each)
npm run lint          exit 0
npm test              Test Files 45 passed (45), Tests 543 passed (543)
npm run test:web      Test Files 15 passed | 1 skipped (16), Tests 264 passed | 72 skipped (336)
site check dist/site  "files": 24, "leaks": [], "licences": true
history-secrets.ts    3 parts, 84 commits, "leaks": []
```

The 72 skipped tests are the pictures of every screen, which run in Chrome only. No Solidity changed, so `forge test` was not run. The search for secrets first stopped at a made-up URL in one of my new tests. None of the values in `.env` was in it, and it is now listed as made up.

## NOT YET PROVEN

1. **The cause of the failed run,** and that a run on GitHub now works. Only a push shows it.
2. **The real site:** hashes, load times, the live flow, a judge's first visit, three scheduled runs in a row.
3. **MetaMask.** The rehearsal used a stand-in wallet on this computer.
4. **The form's fields and limits.** We have not seen them.

## Chosen without asking

- **I merged the branch `p7` into local `main`,** so that one push brings the fixes. If you want to push only the release candidate: `git push origin 11737d0:main`.
- **A fourth provider** instead of only a clearer message: without it, two common faults at once stop the data. It adds one host to the page's security policy.
- **The page got it too.** That is close to a new feature. Reason: it repairs the red box that you saw on the live site.
- **Two planned times,** not more: GitHub starts what it wants, and each run costs the providers the same.
- **The form says "with an AI coding assistant",** because the public commits say so.
- **The video shows the README for "0 mismatches",** because no screen of the app shows that number.
- **Post 2 has three numbers,** because 15.3% must not stand without its 240 of 1,573.

## New transactions

One new treasury, RECORDING_8, `0xd01B3c31c6530E1cc13b49A2f9e2da01e562931B`: 24 transactions of the seed (`data/seed.json`) and three of the rehearsal: [access ended](https://testnet.bscscan.com/tx/0xec8a7d3e61b3674a242029b6960c485e20eb79849f32e9d77f32eb0d9220843c), [access for the contract](https://testnet.bscscan.com/tx/0x1b6498114e296fd558465fc819cb69c46cd0be7a14eb25ccd2c3cd89c24e3d2c), [the total](https://testnet.bscscan.com/tx/0x0c82742fd7bdd7b9f0807e91281335f1ba07f94347b77987d44464ca148b2e5c). Left: TREASURY 0.4259 tBNB, PAYER 0.0100. SHOWCASE, RECORDING_2 and RECORDING_5 sent nothing.

## Morning list

1. **Push, before 24 Dec, 03:40 IST.** One command. The last successful build took 3.5 minutes. You should see a green run "Web app" under [Actions](https://github.com/Monarchy712/Heimdall/actions). If it is red, open it: the reason now stands under "Annotations", without a log.
   ```bash
   git push origin main
   ```
2. **Open [the demo](https://monarchy712.github.io/Heimdall/) and click "Open the demo".** 1 minute. You should see "confirms all 11 findings" and no red box.
3. **The old run's log,** if you want the cause: open [run 51201462760](https://github.com/Monarchy712/Heimdall/actions/runs/51201462760), sign in, open the failed step, and send me its last 20 lines. 2 minutes.
4. **Tell me that you have pushed.** Then I do Part D.
5. **MetaMask test:** `docs/MANUAL_TEST.md`, 14 steps on RECORDING_5. The guide says what you should see at each step. We have no measured time for it. Until 24 Dec, 05:30 IST, thirdweb has no free requests left for this computer, so a page can take about 30 s to load.
6. **Read the drafts,** choose option A or B for the first post, and fill in the three tags. Then count again:
   ```bash
   node docs/submission/count.mjs
   ```
7. **Look at the form on HackQuest** and send me its field names and length limits.
8. **Record the video** on RECORDING_2, after steps 1, 2 and 5: `docs/submission/DEMO.md`. It works once per treasury.

## Local commits that are not pushed

`main` holds everything. The 27 commits of phase 6 (`git log --oneline df047d6..11737d0`), and since then:

- `3754f8e` a failed data job says why in public
- `c6bff4c` the sentence about money in two totals
- `a8632aa` the fourth provider, two planned times, the correction of GATE 6
- `e16adb9` the drafts and the rehearsal
- `ab1544b` the new page compared with the public one
- `6680658` the 27 corrections
- this report, and the merge into `main`

The tag `v1.0.0-rc1` was not moved.

**Nothing useful is left without Samyaak.** The rest needs the push, a sign-in, a real MetaMask, or a decision about the drafts. So I stopped early, at 02:35 UTC.

## Correction, 23 Dec 2026, 06:10 UTC: the push failed

Run [51254062171](https://github.com/Monarchy712/Heimdall/actions/runs/51254062171), commit `cf578cb`, stopped at `npm test` after 66 s. Nothing was deployed. **Cause: PROVEN,** by its annotation and by the same error in a clean clone. `cli/test/audit-held.test.ts` read a Solidity file in `dependencies/`, a folder that is not in git. It passed on this computer only. My mistake: I had never run the tests in a clean clone.

- **A8 was wrong.** "None flaky" is not true: the clean clone also failed a test that measured real milliseconds (189 instead of 190). It now uses a simulated clock.
- **Fixed in `bea7455`,** tests only. The first test reads the same interface from the npm package, and still the pinned file where it exists.
- **Checked as GitHub does it,** in a clean clone without `.env`: `npm test` 4 of 4 runs green on 4 processors each (537 passed, 6 skipped: they need Foundry's output). Then the build, `site data` from the published site, and `site check`: exit code 0 each.
- **The data job had the worst day so far:** thirdweb and OnFinality were both really used up. It still ended with exit code 0, after 433 s; PublicNode confirmed 38,482 events.
- **The search for secrets had not covered this report.** It ran before the report was committed. On `cf578cb` it stops at the three links to transactions above: a public hash looks like a token to it. No value of `.env` is in the history. Such links are now left out of that one rule, and their hashes are still tested as private keys.
- **My tests had filled the disk** with 1 GB of temporary folders, and one run then failed with 8 timeouts. They now clean up; the next run passed, 543 tests in 22 s.
- **Not proven:** that the run on GitHub is green. The upload and the deployment ran only there.
