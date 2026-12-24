# Decisions

## ADR-000 The project is named Heimdall
- **Date:** 2026-12-22. **Status:** Accepted
- **Context:** The research report uses the name "Sightline".
- **Decision:** The name is Heimdall, npm package `heimdall-fhe`. `docs/research/DECISION.MD` stays unchanged and keeps the old name. The brief wins where the two differ.

## ADR-001 Toolchain and pins
- **Date:** 2026-12-22. **Status:** Accepted
- **Decision:** Foundry dependencies come from `zama-ai/fhevm-foundry-template` at `da6b0f7`: `@fhevm-solidity` 0.14.9, `@fhevm-forge` 0.14.1, `@encrypted-types` 0.0.4, `forge-std` 1.11.0, solc 0.8.27. npm versions are exact: `@zama-fhe/sdk` 3.10.0, `viem` 2.58.15, `typescript` 5.9.3 (the version Janus uses; npm's latest is 7.1.2).
- **Evidence:** npm's latest `@fhevm/solidity` (0.13.4) has no chain 97 branch in `config/ZamaConfig.sol`; 0.14.9 has one.
- **Consequences:** Installing with soldeer adds `version = 2` to `soldeer.lock`. The four dependency entries are unchanged.

## ADR-002 Reuse from Janus
- **Date:** 2026-12-22. **Status:** Accepted
- **Decision:** `cli/lib/{log,logs,parallel,cache,canonical,files,env,rpc}.ts` are adapted from Janus (MIT, same author). Each file says so on its first line, and the README discloses it.

## ADR-003 Missing history is an error, never an empty result
- **Date:** 2026-12-22. **Status:** Accepted
- **Context:** The configured RPC has spells in which it answers old requests with "pruned history unavailable", then recovers. Its public gateway probably mixes archive and pruned nodes. A pruned node that returned an empty list instead of an error would make a scan wrong while looking complete. We have not seen that happen, but nothing rules it out.
- **Decision:** "Pruned" and "missing trie node" answers are retried with backoff at the same range, and the scan fails if they persist. Before and after every scan, three checks must pass on each of three tries: the ACL has code at its deploy block, it has none one block earlier, and its own `Upgraded` log is returned from the deploy block.
- **Evidence:** `cli/lib/history.ts`, `cli/test/history.test.ts`, and the RPC findings in the ledger.
- **Consequences:** This catches a pruned node, not a single lost log. The second fetch path in P2-T5 covers that.

## ADR-004 Readers include the delegates of every reader
- **Date:** 2026-12-22. **Status:** Accepted; proven live, wildcard included (GATE 1, test e)
- **Context:** The brief's scan follows `Allowed` grants. A delegation lets a delegate use the access of its delegator, and any account allowed on a handle can be a delegator. The deployed cUSDCMock implements its observers this way: the token contract makes a wildcard delegation with no expiry (`ConfidentialWrapper._addObserver`).
- **Decision:** After finding the accounts allowed on a holder's handles, collect delegations from **all** of them, the token contract included.
- **Consequences:** One extra log query, filtered by delegator. Without it, a token-wide observer would be missed.

## ADR-005 Scan the whole ACL, not a filtered part of it
- **Date:** 2026-12-22. **Status:** Accepted, confirmed by the project owner. Replaces the scan proposed in the brief
- **Context:** The brief proposed following grants by filtering on caller. On a real holder this missed 19 of 663 grants, because contracts with transient access (no event) allow themselves permanently.
- **Decision:** The full ACL scan is the source of truth: every ACL event since the deploy block, indexed by handle locally. The caller-filtered scan is dropped. `cli/spikes/filtered-scan.ts` stays only as evidence.
- **Evidence:** `reports/p1-filtered-scan.json`, `cli/spikes/filtered-scan.ts`; full scan: 1,016 calls, 151 s, 7.5 MB compressed.
- **Consequences:** One scan serves every holder. A browser should not repeat it on each visit, so the web app (P5) will need a published snapshot plus a short live scan of recent blocks. The snapshot's size has to be watched, because volume is growing.

## ADR-006 Readers set by the token contract are their own exposure class
- **Date:** 2026-12-22. **Status:** Accepted, confirmed by the project owner
- **Context:** cUSDCMock's observers are not `allow()` grants. The token contract itself delegates to them for every contract, with no expiry (`ConfidentialWrapper._addObserver`). The holder did not make that choice and cannot undo it, and a check of the holder's own delegations would miss it.
- **Decision:** Every report has a "token-level readers" section: active delegations whose delegator is a token contract the holder uses. It is shown for each token even when it is empty, as it is today.
- **Consequences:** An empty section is a statement that was checked, not a gap. `verify` compares these delegations with the chain like any other.

## ADR-007 The wildcard case is seeded and always labelled so
- **Date:** 2026-12-22. **Status:** Accepted, confirmed by the project owner
- **Context:** Before our own tests, nobody had made a wildcard delegation on chain 97 (all 166,923 ACL events up to block 149,939,987).
- **Decision:** The demo's wildcard delegation comes from our seeded treasury. Every place that shows it (report, web app, README, video) says it is seeded, never that it was found in the wild. Counts of wildcard delegations on the chain exclude our test wallets, or say that they include them.

## ADR-008 The event history is a hashed tape in the repository
- **Date:** 2026-12-22. **Status:** Accepted
- **Context:** A report is only worth something if somebody else can reproduce it. Free RPCs refuse old history without warning, so a fresh clone cannot depend on them.
- **Decision:** `data/tape/` holds every ACL event and every transfer, operator and observer event since the ACL's deployment, one JSON line per event in chain order, in gzip segments. `manifest.json` pins it to a finalized block (number, hash, timestamp) and gives the sha256 of the uncompressed lines over all segments, so the hash is the same whether the tape was built at once or in updates. Loading checks every hash, count and block range, and any difference is an error. `heimdall tape update` first checks that the pinned block is still on the chain, then adds a segment.
- **Consequences:** `scan` needs no RPC. The tape is 5.1 MB for 184,378 events, well under the 50 MB limit for committing it.

## ADR-009 What counts as the holder's value, and what is EXPECTED
- **Date:** 2026-12-22. **Status:** Accepted
- **Context:** One holder can have hundreds of grants, nearly all of them normal. Token events can be forged: any contract can emit a transfer event that names someone else's amount.
- **Decision:**
  1. A transfer amount is the holder's only if the contract that emitted the event is also the one that gave the holder access to it.
  2. Any other value is the holder's own if the holder was the first wallet to get access. If another wallet came first, it is that wallet's value, shared with the holder, and is counted separately.
  3. EXPECTED: the holder, the token contract, the other side of that same transfer, and the app that created a value, for that value only. Everything else is REVIEW with a reason in one sentence.
  4. An account can be EXPECTED for one amount and REVIEW for another. The report gives both counts.
- **Correction, 2026-12-22 (P3-A1):** the code did not follow point 3. Any contract that had ever sent the holder a token was EXPECTED on all of the holder's values, so an attacker could hide behind one fake transfer. A token is now EXPECTED on its own values only. Another token that can read a value is REVIEW, with a reason that says when this is normal. Of 1,380 real wallets, 49 changed, and 5 of those had been told that nothing needs review.
- **The headline** counts three things apart: transfers and balances, the current balance, and values that apps made (P3-A3).
- **Consequences:** "The app itself" is one role more than the owner's brief listed. Without it, every use of any app would be a finding. The app is still shown, under `apps`.

## ADR-010 How `verify` stays independent
- **Date:** 2026-12-22. **Status:** Accepted
- **Context:** Checking only what the events mention is circular, and a provider that lost one event could also be asked to confirm its own list.
- **Decision:** Two separate checks, with no tolerance in either.
  1. **State.** At 12 blocks (the default), the rebuilt state is compared with the chain's view functions, for pairs that were never granted and for made-up addresses as well.
  2. **Event list.** Every ACL event, the holder's operator events, and the receipts of every transaction that gave access to one of its values are fetched from the provider that did not build the tape, and compared field by field. Sampled whole blocks are compared through block receipts.
  If the second provider cannot answer, the verdict is INCOMPLETE with exit code 3, never PASS.
- **Consequences:** Neither check is enough alone. A dropped grant to an account that appears nowhere else is invisible to the state check, and only the second list finds it (`cli/test/verify.test.ts`). **Known limit:** the free second provider keeps state for only about 10,000 blocks, so the older checkpoints are answered by the provider that built the tape (no longer true, see ADR-012). Those answers come from contract state and not from its log index, but it is the same company. `run.independentCheckpoints` in each report says how many blocks the second provider answered.

## ADR-013 Two kinds of seeded treasury, and one vendored OpenZeppelin contract
- **Date:** 2026-12-22. **Status:** Accepted
- **Context:** The demo needs a treasury that stays exposed, so that judges can scan it, and another one whose access is revoked on camera. Three planted cases need contracts of our own: a token-level reader, an operator with a limit, and the airdrop attack from GATE 2's corrections. Operator limits are not in an OpenZeppelin release yet.
- **Decision:**
  1. `seed make showcase` creates SHOWCASE once. Its access never ends before 31 December 2027, and no command revokes on it. `seed make recording` creates a new RECORDING treasury every time.
  2. The plan is one list in `cli/commands/seed.ts`. `seed check` compares it with what `scan` reports: every planted exposure must be found, and anything else is an error.
  3. SHOWCASE also holds one delegation that was ended while seeding. Without it there would be no revoke event to run a tamper test on.
  4. `src/vendor/openzeppelin-bc5919b/` holds unchanged copies of OpenZeppelin's master branch with their hashes. Only the demo token uses them.
  5. Seeded accounts are named in `data/labels.json` with the note "seeded demo". `scan` prints those names and starts its conclusion with "Seeded demo treasury". `stats` leaves them out.
- **Consequences:** An operator's encrypted limit is a value that the token gives to the holder and to the operator. `scan` now recognises it, so an operator that reads its own limit is EXPECTED. No real wallet on chain 97 has such an operator, so no real report changed.

## ADR-012 PASS needs an independent answer about the state, not only about the events
- **Date:** 2026-12-22. **Status:** Accepted. Corrects ADR-010, which is otherwise still in force.
- **Context:** An outside review found that ADR-010's promise was not kept. The sampled blocks were compared with the provider that built the tape, although the report credited the second provider. Only 1 of 12 checkpoints had an independent answer, and only while the tape's last block was recent: an hour later it would have been 0 of 12, still with PASS.
- **Decision:**
  1. A provider is independent if it did not build the tape. Every check asks independent providers first. The tape's builder only fills gaps, and the report names who answered what.
  2. `verify` extends the event list in memory to a recent finalized block, compares the new events with the second provider as well, and adds a checkpoint there. The free second provider keeps that state.
  3. Two keyless public endpoints of other companies keep state back to the ACL's first block: Sentio and thirdweb. They answer the older checkpoints, the receipts and the sampled blocks. They limit log queries to small ranges or refuse them, so they never supply the event list.
  4. With no independent checkpoint the verdict is INCOMPLETE. The conclusion line says how many checkpoints were independent.
  5. If only the builder can serve whole blocks, the verdict can still be PASS, but the conclusion line says so.
- **Evidence for the endpoints (22 Dec 2026):** 31 public URLs were asked for the ACL's code at its deploy block and the block before, a contract run at blocks 142,000,000 and 149,000,000, and an old log. Two passed everything. The rest wanted a key, had pruned the state, or did not answer. dRPC served old state but timed out on some requests on its free plan. The history guard runs again on every use.
- **Consequences:** A verify report includes a recent block, so its hash is different on every run. Scan hashes are the ones to reproduce. **Known limits:**
  - Heimdall tells providers apart by name. Neither public endpoint says which nodes it runs, so it cannot be proven that they never forward a call to the tape's builder. One sign that they do not: the same 8,000 access checks take the builder about 9 seconds, and them about half a second.
  - If the history lost the only event of the holder on some token, `verify` does not notice (`cli/test/verdict.test.ts`).
- **Correction, 2026-12-22 (P5-A1).** This record used to say that an operator on a token the holder never held can move nothing. It can move whatever arrives later, and the holder was told "no confidential token history". Three cases are now kept apart, and `verify` asks the chain about all of them:
  1. **The holder has the token.** A payment event that names the holder is enough, if the token also opened a value to the holder in that transaction. Three real tokens open only the balance and never the amount. Test: for 78 pairs of wallet and token the last value given in such a transaction was the token's own `confidentialBalanceOf` in 42 of 42 cases.
  2. **The token gave the holder values but reports no payment.** The last value was the balance in only 15 of 36 cases, so Heimdall does not call it one. Its operators count as able to move tokens, and the text says that we cannot tell whether there are any.
  3. **Nothing of the token ever reached the holder.** Operators and observers are listed as "can move any X you receive later" and "will read ...", can be ended, and are counted apart.
  Every verify report now has `covers`: what the verdict stands for, and what it does not. A contract that claims a permission but does not answer when asked is named in the conclusion and never counted as checked. If the holder has that token, the verdict is INCOMPLETE.
- **Effect on 2,011 real wallets:** 55 now see an operator that was hidden: 37 have one that can move tokens today, 19 one that can move what arrives later (one wallet has both). 19 of the 55 had been told "no confidential token history". The number of accounts to review changed for 22; in the others the operator was already listed as a reader.

## ADR-011 The web app starts from a published snapshot
- **Date:** 2026-12-22. **Status:** Accepted. Tested in Chrome 159 (P4-D); the web app itself is P5
- **Context:** There is no backend, and a browser cannot download the full history on every visit. The ACL does not index the handle, so new grants on a holder's old values cannot be found with a filter (ADR-005).
- **Hosting: GitHub Pages.** Everything the app needs worked on a static page under a subpath, with no special headers (`reports/p4-web.json`): Zama's SDK, a decryption by the holder, a revoke through a wallet, and the refusal of the delegate afterwards.
  - Cross-origin isolation is not needed. Only encryption wants threads, Heimdall never encrypts, and without isolation the SDK falls back to one thread by itself (`@fhevm/sdk/core/modules/encrypt/module/init-p.ts:340`). One encryption took 21.6 s that way. No service worker is needed.
  - Zama's relayer and the public RPCs accept requests from a `github.io` page.
- **Decision:**
  1. Publish one file per holder, cut from the tape, plus one shared file with all delegations, all with hashes, next to the web app. `cli/core/slice.ts` cuts them. All 2,013 wallet files give the same exposure map as the whole history, and Chrome computes the same report hash as the command line.
  2. The app loads the holder's file, then fetches every ACL event since the snapshot, unfiltered, and runs the same reducer.
  3. RPC for the events: PublicNode. It gives a page 10,000 blocks per request without a key, but only for named contracts. So the holder's token events are asked from the tokens it already used and from every contract that newly gave it a value.
  4. RPC for view calls: Sentio, then thirdweb. The app asks another provider than the one that supplied the events. Fallback for the events: thirdweb, 1,000 blocks per request.
  5. A scheduled GitHub Action refreshes the snapshot every hour and publishes it as a Pages artifact, without a commit.
- **Measured in Chrome** (the event lists were compared with our own RPC and are identical):

  | New blocks | Requests | Events | Download | Time |
  |---|---|---|---|---|
  | 1 hour (7,984 blocks) | 1 | 2,221 | 74 KB | 1.6 s |
  | 24 hours (191,617 blocks) | 20 | 39,191 | 1.3 MB | 3.5 s |

- **How good is a snapshot plus new events?** `cli/spikes/delta.ts` cuts the history earlier and compares with a full scan. One hour old: 32 of 32 wallets identical. 24 hours old: 282 of 289 identical, and in the other 7 a reason is worded differently. No review count was wrong. **Correction (P5-A2):** one wallet was told that it had no history, although it could read 2 values that were older than the snapshot. A value that first reaches the holder after the snapshot now counts as new only with proof: the receipt of its first transaction must hold an event of Zama's executor that made it there (`cli/core/fresh.ts`). For every other value the page says that it may be older and that earlier readers appear after the next refresh. Repeated with real receipts on 290 wallets and 24 hours: 0 wrong counts, the one wallet now gets the warning, and 312 of 5,468 new values have no proof (mostly values that a user encrypted), so 71 wallets see it. With one hour of new events: 6 of 32.
- **What the page says about its data:**
  - Always: the snapshot's block, time and hash, the last block it added, and who supplied it.
  - Snapshot older than 24 hours: "This snapshot is N hours old. New access is included up to block X. Some reasons may be less exact."
  - New events cannot be loaded: a warning, the time of the state that is shown, and no fixes (P5-C1). The same if the snapshot is more than about a day old (220,000 blocks). This replaces the line above.
- **What the page did and did not check.** It says: "Checked in your browser: each finding on this page against the chain now, through <provider>. Not checked here: that no event is missing. `npm run heimdall -- verify <address>` checks that." The page never shows PASS.
- **Sizes** (compressed): all 2,013 wallet files 11.0 MB, median 3.2 KB, 95% are under 10.5 KB, the largest 1004 KB, the shared delegations 15 KB. The page itself loads 250 KB, and 494 KB with the first decryption. GitHub allows 1 GB per site and a soft 100 GB of traffic per month (docs.github.com, 22 Dec 2026).
- **The data job, as built (P5-B, `cli/commands/site.ts`, `.github/workflows/site.yml`):**
  1. It downloads the published history, checks its hashes, and compares it with the one in the repository. Neither may lack an event of the other.
  2. It adds the new events from thirdweb (1,000 blocks per request, any contract, no key).
  3. PublicNode must return the same access events and Sentio the same token events, block by block and byte by byte. Both must have the same block hashes. thirdweb and Sentio must agree about which addresses are contracts. Since 23 Dec 2026 this is asked about every address that is not one yet, not only about new ones: a smart wallet can be paid before it has code (P7-D3). If one provider cannot answer, the next one is asked. If one answers differently, nothing is published.
  4. It cuts the files, reads them back from disk, and compares the reports of one wallet in 25 with the reports from the whole history.
  5. If any step fails, the workflow stops before the deployment, and GitHub keeps serving the old site.
  - No key is needed, so the workflow has no secret. Runs on 22 Dec 2026: 13,276 blocks and 6,304 events in 133 s, then 527 blocks from the published copy in 70 s, then 2,689 blocks from the repository in 151 s while PublicNode was pruned: Sentio took its place. With one event removed from the published copy, and all hashes made to fit, it refused and wrote nothing.
  - Addresses with more than 15,000 events get no file (3 of 3,619, a token and two contracts of apps). The page says so and names the command.
- **The page's providers, as built:** events from PublicNode, then thirdweb. The check of each finding from BNB Chain's public node, then Sentio, then PublicNode, and never from one that supplied the saved history or the new events. A provider is used only if it returns the last 5 events before the snapshot, has the snapshot's block, and is less than 10 minutes behind. This replaces points 3 and 4 above.
- **Risks:** PublicNode can change its limits, so the app has to try the fallback and say so. GitHub can delay a scheduled run when it is busy, and stops schedules in a public repository after 60 days without activity. Up to 24 hours of delay cost the visitor about 2 seconds, if PublicNode answers.
- **Correction, 22 Dec 2026, evening (ledger N):** PublicNode is a pool, and for some minutes it sends everybody to machines without old events. Then it serves only about the last 20,000 to 30,000 blocks, 2.5 to 3.5 hours. With the hourly job this does not matter. After a longer pause the page falls back to thirdweb, which took 58 s for 38,000 blocks. It is slower, and it says what is missing if thirdweb fails too.
- **Correction, 23 Dec 2026, evening (P7-D7):** the measurement above was made before the page asked about token events for every known contract. With 368 known tokens and 54 new givers, a visit with a saved history 3 hours old asked PublicNode more than 300 questions. It refused, and with thirdweb used up the page was slow (37 to 39 s) or red. The page now asks for all events of ten contracts at once and picks out the holder's itself. It finds the same events with a third of the questions: up to date after 4.1 s (Chrome) and 5.7 s (Firefox). A gap of 56,000 blocks, 7 hours, took 5.1 s without a refusal. At 110,000 blocks, 14 hours, PublicNode refused, and the page depends on thirdweb.
- **A second set of providers for the job.** thirdweb is the only keyless provider that serves long ranges from any contract, but it allows only so many requests a day (ledger O). Without it, Sentio collects, and PublicNode confirms both kinds of events. PublicNode answers only for named contracts, so it is asked about every token, every contract that ever gave somebody access, and every contract in Sentio's list: 1,480 on 22 Dec 2026. **Limit on such a day:** if Sentio leaves out the first event ever of a contract that never gave access, nobody notices (`cli/test/site.test.ts` names this case). No amount can be read there. An operator on that contract would stay hidden until the next `verify`. A contradiction between providers is always final; the second set is asked only if somebody did not answer.
  - Live, with thirdweb really used up: 4,896 events in 108 s, and the same fingerprint as our archive node for all 214,599 events. Then 279 events from the published copy in 61 s.
- **No provider may keep us waiting for hours.** viem obeys "Retry-After" without a limit, and thirdweb answered 22,891 seconds: the job stood still. Above 15 seconds a provider now counts as unavailable, in the job, on the command line and on the page (`cli/lib/rpc.ts`, `cli/test/rpc.test.ts`).
- **The list of disclosures is in the repository too** (`data/disclosures.json`). `tape update` extends it, and two providers must give the same events. Before, the first run on GitHub had to read it from the contract's first block, and every day of waiting made that run longer. The job refuses if the published list and this one differ.

## ADR-014 ScopedDisclosure version 2, and trust by address
- **Date:** 2026-12-22. **Status:** Accepted
- **Context:** In version 1 an unfinished disclosure blocked its amounts for good, and a holder had to confirm 4 transactions. After a disclosure the scanner listed Heimdall's own contract and the auditor as accounts to review, so following Heimdall's advice created new warnings.
- **Decision:**
  1. `cancel(id)` marks a disclosure as cancelled, without a loop. An amount counts as used only if the disclosure that used it was not cancelled. A cancelled total was never given to anyone, and no function can close it later, so using its amounts again reveals nothing.
  2. `disclose(...)` opens, adds and closes in one transaction with the same internal functions as the three steps. There is no second copy of any rule.
  3. Version 1 stays on record in `data/deployments.json`, and `disclosure check --contract` reads it.
  4. The scanner knows these contracts by address (`CHAIN.disclosureContracts`, compared with the deployment record by a test). Their access to amounts that the holder gave them, and the auditor's access to a total, are EXPECTED with their own names. The summary always says how many totals went to how many auditors. A copy at another address stays REVIEW.
- **Consequences:** An auditor who passes a total on is seen: the new reader is a re-share and needs review.

## ADR-015 One pure module for fixes, and what "ended" means
- **Date:** 2026-12-22. **Status:** Accepted
- **Decision:**
  1. `cli/core/calls.ts` and `cli/core/fix.ts` have no Node import, network or key. Their output is an unsigned call (chain, to, data) with a plain sentence. The command line, the web page and a multisig use the same one. `cli/test/pure.test.ts` checks the whole import tree.
  2. Ending an operator with a limit needs no encryption. The V2 layout reads the limit `~0` as "no limit", so the call is `setOperator(operator, 0, ~0, "0x")`. The expiry of 0 ends it.
  3. A fix is reported as ended only after a provider that did not build the tape says so at the receipt's block or later, and a new scan no longer has the finding. If none answers, the result is NOT CONFIRMED, exit 3.
  4. The report never says "fixed" about an account. It says that this permission is over, lists every other way the account still has, and says that amounts already decrypted stay known.
- **Consequences:** Live, a former delegate was refused 2.5 to 2.8 s after the click by the SDK and 4.2 to 4.9 s by the relayer (`reports/p4-fix.json`).

## ADR-016 How the web page sends, reads amounts, and discloses
- **Date:** 2026-12-22. **Status:** Accepted
- **Sending** (`cli/core/send.ts`):
  1. The wallet's account and network are read twice, before and after the checks, because a person can change them in between.
  2. A total is first tried with a view call. If the contract would refuse it, its reason is shown before the wallet opens. A fix is checked against the chain's present state by `refuseFix`.
  3. The page follows the transaction by its hash and its number: pending, slow, dropped, replaced, reverted. Public data about it stays in the browser until it is decided, so that a reload loses nothing.
  4. The events of the holder's own transactions are added to what is on screen, and they stay there until the page has read those blocks itself. They do not move "up to block X", because other events up to there were not read.
  5. If such events do not fit to the history, the page reads the history again.
- **A permission can run out while it is being checked.** The check answers for a later block than the page's. The page then judges all permissions at that later time, so an expiry is not shown as a contradiction (found with Firefox and a real treasury).
- **Reading amounts** (`web/app/read.ts`): the SDK stores decrypted values under keys that begin with `zama:decrypt`. The page gives it a store that refuses these keys. The SDK is loaded only at the first read, so the start page stays small.
- **Totals:** the choice of payments moved from the command line to `cli/core/choose.ts`, and both use it. The page sends at most 100 payments in one total. The contract must see the access given just before, so the trial call is repeated for up to 10 seconds. (Corrected 2026-12-23: this said "2 confirmations", which the code never did.)
- **The auditor's page gives no verdict without a whole history.** If the history ends before the period does, or if the token knows a newer balance of the holder than the history, it says NOT CHECKED.
- **Practice mode** gives the permission to the last 20 bytes of the hash of a sentence. An address is the end of the hash of a public key, so nobody has a key for it. It ends by itself after one hour.

## ADR-017 The published files are compressed, and their size has a budget
- **Date:** 2026-12-23. **Status:** Accepted. Replaces the file layout of ADR-013.
- **Context:** The site held one plain JSON file per address: 171 MB for 218,518 events. An access event was written into the file of every account that it concerns. In the last days the site grew by 12 to 47 MB a day, so it would have reached GitHub's limit of 1 GB in January, during judging.
- **Decision:**
  1. **One packed form for events** (`cli/core/pack.ts`): every address and every 32-byte value is written once, and events point to it. It gives back exactly the same events, or an error (`cli/test/pack.test.ts`, on every saved event). Files are compressed with gzip, and the browser unpacks them with `DecompressionStream`. A browser without it gets a message that names the versions that have it.
  2. **4,096 shared files** (`b/<3 digits>.json.gz`) instead of one per address, so that an event which concerns two neighbours is stored once. Every one of them always exists, so a missing file is never mistaken for "no history". Addresses with more than 3,000 events in a file get their own.
  3. **No file for contracts that can be no treasury:** a token itself, and an app that never held a confidential token and never let anybody move or read one. They read the values of everyone who used them, which was most of the site. The page says what they are and names the command that scans them.
  4. **A budget:** all files together hold at most 8 million events. If there are more, the addresses with the most events lose their files first, and the page says so. The history itself is never cut.
  5. **The history is merged into segments of 250,000 events.** A full one is never written again.
  6. **Warnings** (`cli/core/limits.ts`): the job compares size, time and memory with their limits, and warns on the page of the run when one is less than 14 days away at the last day's growth.
- **Measured** (`reports/p6-size.json`, `cli/spikes/size.ts`), with one busy hour of new events in the job. Its providers answer at once there; a real run adds 1 to 2 minutes for them:

  | | Today | 31 January, last day's growth | 31 January, double |
  |---|---|---|---|
  | Events | 224,758 | 2,712,402 | 5,193,842 |
  | Data on the site | 10.7 MB | 101 MB | 188 MB |
  | Whole site, with the page's own 11 MB | 21.7 MB | 112 MB | 199 MB |
  | Data files | 4,110 | 4,308 | 4,654 |
  | Segments of the history | 1 | 12 | 22 |
  | Job, without the providers | 11 s | 97 s | 178 s |
  | Search for keys in the result | 3 s | 15 s | 29 s |
  | Memory | 0.8 GB | 4.3 GB | 5.5 GB |
  | Addresses with too many events for a page | 1 | 14 | 24 |
  | Page load, fast 4G, slowest of 4 addresses | | 1.9 s | 2.2 s |
  | Page load, slow 4G, slowest of 4 addresses | | 7.6 s | 8.7 s |

  This is the second measurement, made after the audit had changed the files (ADR-020, 021, 023). It found a mistake of ours: since the audit, the program went through all permissions of the chain again for each address, so writing the files took 349 s in the double case, and the job then ran out of memory with a limit of 5.2 GB. Now it looks them up once, and writing takes 57 s (`cli/test/site.test.ts`, "does not go through everybody's permissions again"). The 8 scan reports stayed the same, byte for byte.

- **Limits:** The simulation repeats the last day's events under new addresses. A single account that grows much faster than all others would lose its file earlier. The numbers are from this computer; GitHub's machine has 4 processors and 16 GB.

## ADR-018 What COMPLETE needs
- **Date:** 2026-12-23. **Status:** Accepted
- **Context:** Two false verdicts were found by an outside review and reproduced by tests. (1) With payments p1, p2 and p3, a provider that leaves out p2 still gives the right newest balance, and a total of p1 and p3 was called COMPLETE. (2) A total in a token that only copies the name cUSDCMock got a green COMPLETE.
- **Decision:**
  1. **COMPLETE needs two providers for every block of the period** (`cli/core/confirm.ts`). The hourly job confirms the saved history, and `tape confirm` the part in the repository (`data/confirmed.json`). For the time after that, a provider that did not supply the newest events is asked for the holder's transfers of that token, and they are compared one by one. The same for the events of the total itself, because the period and the list of payments are only there.
  2. Its answer counts only if it has reached the last block and returns events that certainly exist. An empty answer proves nothing otherwise.
  3. If nobody can answer, or two providers differ, the verdict is **NOT CONFIRMED**, with the last confirmed block, or with the transaction and both names. The word COMPLETE is not there. On the command line: exit 3 if nobody answered, 2 if they differ.
  4. **The token is part of the verdict.** If it is not in Zama's list, or the list cannot be read, the first sentence says so with the full address, nothing is green, and the exit code is not 0. Our own demo tokens are treated the same, and explained.
  5. The holder's form asks the same questions before it sends anything. It sends nothing while providers differ.
- **Consequences:** Right after a payment, a total can be NOT CONFIRMED until a second provider answers or the next hourly job has run. Two providers that leave out the same event are not noticed here; `verify` compares more sources.

## ADR-019 What the audit of ScopedDisclosure changed, and why there is no version 3
- **Date:** 2026-12-23. **Status:** Accepted
- **Context:** An audit by an agent that did not write the code (P6-C1) found three ways in which a total can show a payment although the contract accepts it, and one way in which a stranger can make every later total impossible. All were reproduced by tests.
  1. A stranger sends an empty payment. The holder has then "2 payments", and the total is the other one.
  2. The holder's delegate **for the disclosure contract** can read every payment that the contract may use. SPEC said that nobody can use the contract's access. That was wrong.
  3. The same number under a new encrypted value, for example a payment that was paid on, lets two totals be subtracted.
  4. A stranger makes its own empty payment public, or opens it to the auditor. The contract refuses that amount, so every total of the period was refused or called NOT COMPLETE.
- **Could the contract block them?** No, so the deployed version 2 stays.
  - (1) A rule "at least 2 amounts above 0" on encrypted values would stop zeros only. One unit from a sender who tells the auditor has the same effect (`test_limit_neitherDoesAPaymentTheAuditorKnows`). No contract can know what an auditor knows.
  - (2) The ACL has no function that lists the delegates of an account, so the contract cannot find them (`test_limit_theHoldersDelegateForThisContractReadsThePayments`).
  - (3) Two encrypted values with the same number look unrelated to everybody who cannot read them.
- **Decision:** the holder's own client does what the contract cannot.
  1. Before a total is sent, the page and `disclosure create` read the amounts with the holder's wallet (`cli/core/weigh.ts`). Fewer than 2 payments above 0: refused. One payment above 95% of the total, or all payments equal: a warning. No amount is shown, stored or logged. If the amounts cannot be read, the page says what that means and offers to go on without the check; the command line needs `--skip-amount-check`.
  2. Both refuse while the holder has another active delegate for one of the disclosure contracts, and if the other side of a payment made the auditor its delegate there.
  3. A payment that the auditor can read for good, or that is public, is left out of the total and listed apart, on both sides. Such a payment tells the auditor nothing new. A delegation that ended or can end does not count for this.
  4. SPEC names every limit in plain words.
  5. **Added on 23 Dec 2026, decided by the owner: a payment that was paid on (3) stays a documented limit, with one fixed sentence.** If the auditor already has a finished total from this holder, in any token, direction or version of the contract, the page and `disclosure create` say before any signature that the same money may be in both, and that Heimdall cannot check it (`PAID_ON` in `cli/core/choose.ts`). It is information: no refusal, no extra click, no decryption.
     **Why not compare the amounts with the holder's wallet?** Equal payments are normal, such as a monthly fee, so a match would prove nothing. And a comparison misses money that is paid on in parts or minus a fee. Its silence would then look like safety.
- **Consequences:** The check costs one more free signature before the first total. A holder who calls the contract without Heimdall has only the contract's rules. The comments in the deployed source still say that nobody can use the contract to pass on an amount: that is true for the contract, not for the holder's delegates. They cannot be changed without a new deployment.

## ADR-020: What the audit of the scanner changed (2026-12-23)

An auditor who had not seen the code wrote 22 failing tests: ways to hide access from a report, to accuse a normal account, and to stop the hourly job (`cli/test/audit-scanner.test.ts`, `audit-slices.test.ts`, `audit-fresh.test.ts`). All are fixed. The rules that changed:

1. **Who gave a value.** Encrypted values are the same for the same calculation in one block. A payer's contract can therefore open a token's own value to the holder a moment before the token does. Heimdall kept only the first giver, so the token's own grant was dropped and the holder "held no token". Now every giver is kept, and a value belongs to a token if the token is one of them.
2. **Several contracts claim one payment.** Nobody can tell which one lies. Every one counts as a token of the holder, and an account is "the other side" only if all of them name it. A false claim can add to a report, but never hide anything. **Corrected on 24 Dec 2026:** it could. A reader could claim the holder's *balance* as a payment of its own contract. Now a contract's word counts only in the block in which the holder first got the value (ADR-026).
3. **The current balance** is the last value that the token opened *before* its last transfer event in that transaction. Some tokens open one more value afterwards (`confidentialAvailable`). Checked on every holder and token in the history: 3,478 of 3,478 are the same as the chain at block 150,009,987, before the change 9 were not.
4. **An encrypted limit** belongs to one token and one holder. Any contract can name any value in its event.
5. **Two tokens with one name** are shown with their addresses in every sentence, and the summary says how many accounts can move which token.
6. **A holder's file** holds what others did only as far as a sentence of the report needs it. Before, 15,000 worthless events about the zero address were copied into everybody's file.
7. **An address with other bits before it**, which no compiler writes, makes a token event unreadable. The report says when a token sent such events.

What stays possible: anybody can send one address about 15,000 events. The page then says that there are too many, and the command line still scans the address.

## ADR-021: What the audit of the data job changed (2026-12-23)

An auditor wrote 29 failing tests about a bad provider, a bad published copy, cheap look-alike events, and the workflow (`cli/test/audit-job.test.ts`). It corrects ADR-013 in these points:

1. **The repository decides about its own blocks.** The job used to stop if the published history and the repository differed. Now an event that the published copy lost comes back from the repository, and an event that only the published copy has is refused. Token names and the record of who confirmed what follow the same rule.
2. **What comes after the repository's last block** is known from the published site alone. Each run asks other providers for 40,000 of these blocks again, in turn. A difference stops the job with a message that says how to repair it. The workflow can also be started by hand from the repository's history (`from_repository`).
3. **One contract cannot stop the job.** A contract that answers every provider differently gets no name. Which of many addresses are contracts is one question for 1,000 addresses (`src/verify/HasCode.sol`, compared with 3,816 known addresses on two providers: no difference). A token event keeps at most eight words of data.
4. **Providers.** The time of the last block is compared as well as its hash. Two providers more than 2,000 blocks apart mean that one stands still. One that is a few blocks behind is not a contradiction. A question ends after 20 seconds. Any one of the three providers can be missing.
5. **The TypeScript tests run in every workflow run**, not only after a push. (The Solidity tests do not run there, and 6 tests that need Foundry's output are skipped. Both run before each push, on our computer.) Before, a commit with failing tests was published by the next hourly run.
6. **Many small addresses with the same first digits** go into further parts of their bucket, not into a file each.

Accepted: if thirdweb has no free requests left and Sentio leaves out the first event ever of a contract that gave nobody access, no provider notices it in that hour. The next turn of point 2 with thirdweb or Sentio as the open source stops the job, and the repository repairs the history. Token names and contract flags that were first seen after the repository's last block come from the published copy; two providers agreed on them at the time.

## ADR-022: What the audit of fixes, totals and wallets changed (2026-12-23)

An auditor wrote 27 failing tests about wrong accounts, wrong calls and false endings (`cli/test/audit-fixes.test.ts`, `audit-create.test.ts`, `web/test/audit-fixes.web.ts`). Rules that hold from now on:

1. **"We found no other way in" comes from a new reading of the chain,** made after the fix. The page adds the events of the fix at once, and says what the account can still do only when it has read every event up to that block.
2. **A replaced transaction is an open question.** The wallet sends a sped-up transaction under another hash. The page asks the chain what the other one did before it says anything. For a total it looks for the contract's events. If it finds none, it says so and sends the holder to the list of earlier totals. It never says "nothing was disclosed" from the hash alone.
3. **A total is done only if the events show exactly what was asked for:** same auditor, token, direction, period and payments.
4. **Who may confirm an end:** nobody who collected the saved history or supplied its newest part. The list is kept with the waiting transaction, so it survives a reload. The command line follows the same rule.
5. **What waits in the browser's storage is not trusted.** Every page of the same address shares that storage. A kept question must belong to the finding that it is kept for, otherwise it is thrown away.
6. **The number of a finding has 128 bits.** With 32, two token addresses with the same number were found in 3 seconds. Links to findings from before 23 December no longer work.
7. **A total contains only amounts that the token itself opened to the holder** (ADR-009, point 1). In the saved history this leaves out 54 of 10,566 payments of wallets. All 54 were sent by app contracts, in two tokens that are not in Zama's list.
8. **Public balances count as known to the auditor,** and so does a difference between two balances that holds a payment outside the total.
9. **The command line asks a second provider** whether a payment is missing before it makes a total, as the page does. `--allow-known-payments` lets known payments through and nothing else.
10. **A wallet is identified by its own number for this page view,** not by its `rdns`, which another extension can copy.

Not solved: if the chain reorganises after the receipt, the page does not look again. The independent answer comes from a later block, which makes this unlikely. Two tabs share one place for a waiting transaction, so the second one can overwrite the first. The transaction itself is not affected.

## ADR-023: What the audit of the page changed (2026-12-23)

An auditor wrote 27 failing tests for the page (`cli/test/audit-page.test.ts`, `web/test/audit-page.web.ts`). The common cause: one provider that lies could still make a green COMPLETE, or an empty list of permissions. Rules that hold from now on:

1. **An answer about events may hold only what was asked for:** those blocks, those contracts, those topics. Anything else means that the provider is not used. An event with an older block number counted as confirmed before, or pushed a confirmed event out.
2. **"Confirmed" has two ends.** Events of totals count as confirmed only up to the block of the list that they came from, also when the page has a newer index.
3. **A block from the future is refused** (more than 2 minutes ahead of the computer's clock). It made every permission with an end look over.
4. **Two providers must say the same** about the time of a block, about Zama's token list, and about the decimals of a token that is newer than the saved history. If they do not, the page shows the block number, "we could not look up the token", or the amount in the smallest unit.
5. **Whoever says that a fix is in a block does not also say that the permission is over** (ADR-015).
6. **A token's address stands next to its name wherever somebody decides something:** the overview, the page of a permission, and the alarm about a missing payment.
7. **A verdict belongs to one total, and a read amount to one token.** Neither is shown for another one.
8. **Each file of the saved history says where it belongs.** The file of other addresses looked like an address without a history.
9. **The page does not show the text of a provider or of a link as its own words.** Our own phrases have their own class of error. The words of a wallet or of Zama's SDK are quoted, without hidden characters.
10. **Inside a frame of another site the page shows only a link to itself.** The policy in a page cannot forbid frames, and GitHub Pages does not let us send the header that can.

Accepted: if two of the providers lie together, the page can be wrong. `verify` asks more of them. If a computer's clock is more than 2 minutes slow, honest blocks are refused as well. The page then says that the clock may be slow.

## ADR-024: Dependencies (2026-12-23)

An audit of all 152 packages found no known problem (`npm audit`: 0, OSV: 0). What changed:

1. **The page ships the licence texts** of the packages in it (`licenses.md`, linked at the bottom). `site check` fails without them, so nothing is published then. Zama's packages are BSD-3-Clause-Clear, which grants no patent rights. The README says so.
2. **`tsx` is a real dependency,** because the command line runs with it. Before, `npm ci --omit=dev` gave an install in which no command worked.
3. **The example contract of Zama's template is gone** (`FHECounter`). Nothing used it.
4. **`npm audit` runs after each push and only warns.** A new report about a package must not stop the hourly data.

Accepted: 84% of the code that the page may load is Zama's library for encrypting. The page never encrypts, so browsers do not download it, but the SDK offers no build without it. The OpenZeppelin contracts 0.5.3 were made with `@fhevm/solidity` 0.11.1, and we compile them with 0.14.9. Only that one knows chain 97 (ADR-001), and all contract tests run with it.

## ADR-025: A fourth provider, and a second planned time (2026-12-23)

**What happened.** The first scheduled run ([51201462760](https://github.com/Monarchy712/Heimdall/actions/runs/51201462760), commit `df047d6`, 22 Dec 23:48 UTC) stopped after 278 s in "Extend, confirm and cut the history" with exit code 2. Nothing was published, as it should be. GitHub shows the log only to people who are signed in, so the cause is not proven. The published `index.json` names Sentio as the builder: the run before it had already gone on without thirdweb.

**What we found by replaying that commit** with recorded events and providers that fail on purpose:

1. Sentio was in both sets of providers. If Sentio alone did not answer, the job stopped with exit code 2. A third set (ADR-021) had already closed this in `main`.
2. In `main`, thirdweb without free requests **and** PublicNode without old blocks still stopped the job, with exit code 3. Both happened at the same time on 23 December at 02:12 UTC, on this computer: thirdweb had no free requests left for the day, and PublicNode had no old blocks in 6 of 8 looks within 35 minutes.

**Decision.**

1. **OnFinality is a fourth provider of the job.** It only confirms, and it is asked only if thirdweb or Sentio did not answer. It returned the same 11,114 events as the true list for 41,568 blocks (ledger, P). A real run on 23 December, with thirdweb really used up, ended with exit code 0 after 66 s: Sentio collected, PublicNode and OnFinality confirmed 4,072 events. No check is weaker: two providers must still name the same events, and a contradiction is still final.
2. **The page asks OnFinality last for new events,** if PublicNode is too busy and thirdweb does not answer. That is what a visitor of the public site saw on 23 December at about 01:24 UTC. The page still says that one provider alone supplied the new events. Seen with the real providers on 23 December: at 02:23 UTC the public page (phase 5) gave up after 24 s, because PublicNode had no old blocks and thirdweb was too busy. One minute later, this version on our computer had 38,500 blocks to catch up, met the same two faults, and confirmed all 11 findings after 27 s and 26 s, with 32 and 30 questions to OnFinality.
3. **A run that fails says why in an annotation** (`::error`), with the reason of every provider. Annotations can be read without signing in (`cli/lib/annotate.ts`).
4. **The run is planned twice an hour,** at minutes 17 and 47. GitHub started 1 of the first 7 planned runs, 31 minutes late. A run asks nearly the same number of questions for 1,273 new blocks as for 35,436, because most of them check old blocks again (ledger, P). So a second run costs as much as the first, and each provider's limit allows it.

**Accepted.** The job still needs Sentio **or** thirdweb: nobody else serves token events from any contract over a long range without a key. If thirdweb has no requests left and Sentio does not answer, the job stops and the old site stays.

## ADR-026: What the second audit changed (2026-12-24)

Nine auditors that had not written the code looked at one part each and proved most findings with failing tests. Details and what stays open: `docs/reports/P7_AUDIT.md`. No contract changed.

1. **A contract's word about a value counts only in the block in which the holder first got it.** Later, a contract can call the same value a payment or a limit, and an account with access disappeared from the review list. ADR-020 point 2 is corrected.
2. **`verify` gives a verdict in spite of strange contracts and silent providers.** One that does not answer is left out. If nobody is left, the result is INCOMPLETE, exit 3, and not a crash.
3. **A total that holds new or destroyed tokens is NOT COMPLETE.** A holder can make tokens for itself in some tokens, and such a total got a green COMPLETE. The verdict now names mints, payments to itself, and a total of another holder that shares payments.
4. **A payment may be left out only if a second provider confirms that the auditor can read it.** The auditor's newest delegations need two providers as well. One provider alone could hide or invent both.
5. **The form belongs to what is on screen.** A result for an older form is dropped, nothing is sent if the form changed while the wallet read the amounts, and a preview ends when newer events arrive. Before, a total could go to an auditor that had been corrected in the meantime.
6. **"Nothing was sent" is said only if the wallet says so** (codes 4001, 4100, -32002). After any other error, the page tells the person to look into the wallet.
7. **The time of a block with a fix is the earliest that a provider gives.** A later one could make other permissions look expired. A receipt counts only for its own transaction.
8. **An endpoint under two names is one provider.** It cannot confirm itself.
9. **The data job:** a short first range no longer makes every later question short, the parts that are asked again take turns by chance and not by the clock, and one failure of GitHub Pages no longer ends a run.

Accepted: a value in a rare number type (16 values in the history) counts as a balance in the report. A download that times out is repeated and not made smaller. After about 2.5 days without a finished run, a run may no longer fit into its 2 hours (an estimate, not tested). Then `tape update` and a push repair it.
