# Final Decision Report: BNB Privacy Hackathon. Drop SealedBooks and build "Sightline"

## 1. The decision

**Drop SealedBooks as the product. Build Sightline and enter only the Zama track.** Sightline answers one question for anyone holding ERC-7984 confidential tokens: who can spend these tokens, and who can read the encrypted amounts? It rebuilds the answer from the chain's full event history, checks the rebuild against the chain's own view functions with zero tolerance, flags read access that a state-only check misses (wildcard delegations, residual and re-shared access), and offers one-click fixes: revoke, or swap a blanket disclosure for a scoped one computed with FHE. SealedBooks fails the competitor audit. Goldsky plus Zama's on-chain delegation already gives an auditor an independent, decrypted transfer stream. "Completeness" for a known set of addresses is just a log scan. Its auditor-sees-totals feature already appears in at least five hackathon entries. Sightline is the HookTape/Janus pattern carried over to confidential tokens: replay real history, prove the rebuild exact, show something non-obvious, and give binary acceptance tests. Its weak point is demand. Nobody has yet been shown complaining about ERC-7984 permissions, because the market is young. The pain is inferred from the token design, from Zama's own guidance and from the proven ERC-20 approvals market. The demand test in section 7 must run this week.

**The ten answers (section 9 of the brief):**

1. **Retain SealedBooks?** No, not as the product. Its one technically sound piece, an FHE-computed period total disclosed only to an auditor, survives as Sightline's "scoped disclosure" module.
2. **A stronger opportunity elsewhere?** Yes. Sightline, in the same Zama track, scores 75/100 on your weights against 52 for SealedBooks.
3. **Best problem-solution fit?** Sightline. The problem is built into the standard: operators have no amount cap, the ACL has no read-only grant, `FHE.allow` cannot be undone, and revoked delegations look identical to never-granted ones in state reads. No shipped product puts these into one view with a revoke button.
4. **Strongest differentiation?** Sightline. Each piece exists separately (Zama SDK calls, TokenOps operator helpers, Blockscout transfer indexing, revoke.cash for ERC-20), but no shipped product puts them together (verified as far as the searches reached; see section 6).
5. **Achievable by January 15?** Yes. The core is a viem/TypeScript log reconstructor plus a Foundry-tested contract, which matches your Janus skill set closely. The riskiest piece, scoped disclosure through an EOA's `ACL.allow`, has a fallback that stays inside the project.
6. **Which track?** Zama, "Confidential Onchain Finance", and only Zama. Nothing in the official text says one project can win several tracks, and Sightline needs no other partner's technology.
7. **Exact MVP?** A CLI plus static web app for BSC testnet (chain 97), with read-only support for Sepolia: scan → exposure map → `verify` (zero mismatches against on-chain views, hash-bound report) → revoke actions → a ScopedDisclosure contract that sums a period's transfer amounts under FHE and lets only the auditor decrypt the total.
8. **Best three-minute demo?** Scan a seeded treasury wallet. Reveal five hidden exposures, including a wildcard delegation and an auditor who re-shared a handle. Prove the rebuild exact. Revoke live and show the delegate's decryption now fails. Replace blanket audit access with one FHE-computed total. Then run the scanner read-only on real Sepolia history. Script in section 10.
9. **What not to build?** Payroll, invoices, AI agents, Nym or Hinkal modules, an indexer service or database, mobile, KMS-threshold "fixes", address/timing privacy, auto-revoke bots, support for non-Zama ERC-7984 implementations.
10. **What makes us confident enough to commit?** Three gates: (a) the complete log download on chain 97 passes by Thursday, Dec 24; (b) the exactness check passes with zero mismatches by Monday, Dec 28; (c) at least two of the people contacted in section 7 reply that they would use, link to or integrate it, or that users have asked for it. If (a) or (b) fails, use the fallbacks in section 10, not a new idea.

**Realistic odds, in words:** a credible top-five contender in the Zama track, not the favourite for first place. In its favour: up to five winners; a field crowded with near-identical payroll and treasury apps; a rubric that literally asks "what stays encrypted, and who can decrypt it?", which is exactly what Sightline answers and checks on chain; and a demo with an objective pass/fail moment. Against it: past Zama builder-track winners have been finance products (Season 3's first place was "Confidential Safe Wallet: Multisig Treasury Management"), and tooling has won only in bounties that asked for it (the December 2025 bounty asked builders to "Build The FHEVM Example Hub"). Judges may see Sightline as a security tool rather than a finance app. The ScopedDisclosure module and the treasury framing exist to reduce that risk, not remove it.

---

## 2. SealedBooks verdict and competitor audit

**Verdict: reject as the main project.** SealedBooks bundles functions that already exist (decrypted export, auditor totals) with a "completeness" claim that is either trivial (scanning the logs of known addresses) or impossible on chain (proving the company has no other wallets, tokens or off-chain payments).

### Level A: hackathon entries

**Method and limits (stated plainly):** the HackQuest gallery could not be read. The fetched page shows the "Project Gallery" tab and filters but no project list, because the list is JavaScript-rendered. Entries were found by searching GitHub. For every repository below I read README text only, through search-result extracts. **I did not open contract source, test or deployment files for any of them**, so test counts and deployments are as the authors claim them, not verified.

| Entry | Track (claimed) | What the README claims | Auditor mechanism | Reconciliation | Independent completeness check |
|---|---|---|---|---|---|
| SealedPay (Simplemon-41) | Zama | Live BSC testnet run via the Zama relayer; a sum-check boolean publicly decrypted with KMS proof; auditor decrypted run total (6,000); auditor denied an individual salary by ACL | `grantAuditor`: run total only | Sum-check that run total equals the sum of salaries | No |
| Sealed Invoice (nauquu) | **AnomaPay** (though built on Zama) | Live demo on chain 97; vault checks balance ≥ amount under FHE; batch payroll up to 20 invoices | `grantViewingKey(invoiceId, auditor)`: one invoice | No | No |
| SealedTreasury (Miqbana19) | Zama | Encrypted contributions summed with FHE | Temporary, total-only ACL grant | No | No |
| VeilPay (XYZyrAI) | Zama + Nym | Batch payroll, budget caps, milestone escrow | `sharePayslipWith`, `grantAuditorRecipientAccess` | Owner "reconciliation" access | No |
| 404Seal (Ghost403-ux) | Zama | **Dry-run only: "no contract deployed"** | Expiring, revocable ACL decryption | No | No |
| GajiRahasia (sayfmuhammad863) | Zama | "Encrypted payroll ledger MVP"; 13 tests claimed; no token settlement | One auditor per employee | No | No |
| SealedPayroll (mikeykun477) | Zama | Aggregate payroll total for employer and optional auditor | Aggregate-total decrypt | No | No |
| sealed-payroll-bnb (rizalarkana77) | Zama | "Testnet payroll credits, not custody of real cUSDT" | One balance after `grantAuditor` | No | No |
| PHANTOMY (shapirags27-cyber) | Zama | "Not yet deployed to a live testnet" | n/a | No | No |
| clan-protocol (mauyaa) | Zama | One-transaction team payouts in cUSDC | Named auditor sees the total | No | No |
| Veil (Prasannaverse13) | ~8 tracks | Eight modules plus a static "Exposure Ledger" per module | Selective disclosure | No | No |
| ciphervault (kenzofebriano) | Zama | `revokeAuditorAccess` "re-randomizes the compliance ciphertext handles" | Revocable auditor (own vault only) | No | No |
| SealedLot, SealedRate | Zama | Sealed-bid auctions settled in cUSDCMock | Public outcome only | n/a | n/a |
| Pryva, Sealed Escrow | Zama | Not re-inspected in this pass | — | — | — |
| VeilLedger, VeilTreasury | — | **Not found** by search | — | — | — |

**What this shows:** "auditor sees totals or one item" is now standard. No entry found checks completeness independently. That gap is real, but section 2's Level C explains why it is not worth filling as SealedBooks proposes. A secondary finding: no entry found maps or audits the permissions themselves. Each app documents its own "who can decrypt" table by hand in its README.

### Level B: commercial products

- **Goldsky (verified from its documentation).** The `zama.decrypted_transfers` dataset streams ERC-7984 transfers with decrypted amounts on Ethereum, Polygon, Sepolia, Polygon Amoy and **BSC testnet (chain 97)**. It works through a delegate key that "wallets authorize on-chain" via Zama's ACL, and "delegations are per token". Goldsky warns: "Treat the delegate key as readable by the platform, which is why it must be a dedicated, unfunded key." Self-hosting uses open-source `erc7984_decode` and `zama_decrypt` transforms. **Meaning:** steps 1 and 2 of SealedBooks (rebuild the ledger, decrypt authorised amounts) are a configuration file for any Goldsky customer. Steps 3 to 5 are a SQL query on top.
- **Cryptio, Bitwave, Request Finance:** I found no public evidence that any of them supports ERC-7984 (searched, not found). Their core business (multi-wallet ingestion, subledger-to-general-ledger reconciliation, roll-forwards) is advertised and well established. Wallet roll-forwards are a standard auditor workpaper "to test existence and completeness". Once Goldsky emits decrypted rows, these vendors need ingestion work, not a new invention.
- **Does ERC-7984 change the opportunity?** Only briefly. The only new problem is getting decryption rights, and Zama's delegation plus Goldsky's pipeline already solve it.

### Level C: adjacent technical work

- **Auditing standards.** The AICPA digital-assets practice aid is "expressly nonauthoritative". It ties transaction monitoring to "occurrence, completeness, accuracy, existence, classification, valuation, and cut-off". Its core completeness problem is the **wallet inventory**: practitioners' PBC (prepared-by-client) lists begin with "every address, exchange account and custodian account". The aid also warns that custodians commingle assets, so "the blockchain is no longer representative of the entity's holdings alone". No on-chain verifier can prove a company disclosed every wallet. That is the part auditors actually worry about, and SealedBooks cannot address it.
- **Reconciling against the encrypted balance** adds almost nothing. In OpenZeppelin's ERC-7984, `_update` credits exactly the `transferred` amount and emits `ConfidentialTransfer` for every movement. A roll-forward of decrypted transfers against the decrypted balance simply re-proves the token contract is correct. It does not show that the company's books are complete.

### The seven critical questions

1. **Does an independent completeness-verification product exist?** Not under that name for ERC-7984. Its inputs (decrypted streams) and its logic (roll-forward) both exist (verified: Goldsky; inferred: accounting vendors).
2. **How hard would it be for data providers to add?** Easy: a decrypted dataset plus a sum and comparison (inferred from Goldsky's schema: `from_address`, `to_address`, `zama_amount`).
3. **Is the missing feature technically substantial?** No.
4. **Is there an identifiable buyer?** Not now. Zama's December 15, 2026 announcement, as quoted by The Crypto Times, puts BSC mainnet in "Q1 2027" (other outlets say only "2027", and Criptolog notes Zama calls it "a target rather than a confirmed deployment date"), and L2BEAT notes no Ethereum-mainnet confidential token has an observer yet.
5. **Would an auditor use this workflow?** Unlikely as designed. An auditor would get delegated access and pull data through Goldsky or their usual vendor. The real completeness risk (undisclosed wallets) is off chain.
6. **Is the market developed enough?** No (Zama on BSC is testnet only).
7. **Would a judge tell it apart from payroll and accounting entries?** Barely. "Auditor sees totals" is already in SealedPay, SealedTreasury, VeilPay, clan, SealedPayroll and others.

---

## 3. The HookTape standard and its own prior art

**What made HookTape/Janus work:**
- a narrow user (hook and LP-strategy developers);
- a concrete pain (backtests on simulated or other-version data);
- prior art that covered only parts of the problem: Arena (simulated prices), hook-rehearsal (fork diffs), Hindsight (one hook's own Python backtest) and the ETHGlobal V4 Replayer (v3 history replayed into v4);
- one missing end-to-end workflow (real v4 history → exact local rebuild → benchmark);
- determinism (hash-bound reports a fresh clone reproduces);
- binary acceptance (7,478/7,478 swaps, 15/15 checkpoints, 0 FAIL);
- an anti-tautology test (wrong state is caught);
- explicit non-goals;
- a counterintuitive finding (the same hook helped one pool and hurt another).

The prior-art list comes from your blueprint and was not re-verified in this pass. The lesson is differentiation, not novelty: Janus won on exactness and on joining the pieces into one workflow, not by inventing a new primitive.

**Sightline against the standard:**

| Criterion | Sightline |
|---|---|
| Clear user | ERC-7984 holders and treasurers on Zama |
| Specific pain | No single view of spend and read permissions |
| Partial prior art | Zama SDK, TokenOps, Blockscout, revoke.cash |
| Missing end-to-end workflow | History → exposure map → exact verify → fix |
| Deterministic | Yes |
| Binary acceptance | Zero mismatches against on-chain views |
| Anti-tautology | Planted exposures plus corrupted events |
| Counterintuitive finding | Revoking does not remove read access already granted |

---

## 4. Problems found across the nine tracks

Depth varied by track. The tracks marked "limited" below were not researched far enough to support a candidate.

- **Zama (deep).** The pain is the permission model, not more apps.
  - OpenZeppelin warns that setting an operator "for any amount of time allows the operator to take all of your tokens".
  - Zama's wrapper docs: an observer "can decrypt the confidential balance of every holder… the amount of every individual transfer", "has no expiration", and only the wrapper owner can add or remove one.
  - CMTA's CMTAT-Confidential README: "there is **no read-only ACL**: any address allowed on a handle can… allow() it to any third party or allowForDecryption() it to make the balance publicly and irreversibly decryptable by anyone."
  - Zama SDK docs: after revocation, state reads cannot tell "never-set and revoked" apart; "query RevokedDelegationForUserDecryption events".
  - Zama's wallet guide tells integrators to "always show current operator approvals with expiry and a one-tap revoke". That is advice to wallet builders, not a feature Zama ships.
  - Field crowding is verified: 10+ payroll entries plus treasury and auction clones.
- **Nym (deep). Saturated.** At least nine entries already ship automatic four-part routing reports: mixwall, nymlane, bsc-nym-anon-rpc, MixGuard, bnbchain-mcp-nym, Tattle, Quietpipe, receipt8004 and bnb-nym-stealth-rpc. Some include CI runs and bypass checks that fail closed. **MixProof is dead.**
- **Privacy Pools (medium).**
  - 0xbow announced Privacy Pools v2 on October 20, 2026 across seven chains including BNB Chain, and announced BNB support on October 26, saying users could "earn yield, send, request, and swap" (BNB, USDT, U, FDUSD; Aave yield on USDT; swaps).
  - Coverage of the v2 launch notes that deposits reveal the "wallet address, asset and amount" and that "a quiet pool offers less unlinkability than a busy one".
  - Real developer pain: the ephemeral-pay entry found that the v2 SDK's stealth meta-address format (65-byte uncompressed) differs from 33-byte kits, so a recipient "will silently miss payments".
  - SDK availability is settled: the earlier conflict is resolved. Packages are cited as `@0xbow/privacy-pools-v2-sdk 1.1.0` and `@privacy-pools-v2/evm-sdk` v1.2.0 (names differ across sources; confirm before use).
  - Entries: SaltoPay, Kuitansi, ephemeral-pay, VeilPool, Veil.
- **AnomaPay (limited).** Provisional criteria; non-code entries welcome. The Sealed Invoice entry was filed here despite being a Zama app, which suggests confusion over track boundaries.
- **Four.meme (limited).** Welcomes an "app, tool or mechanism"; labelled simulations may qualify. Not researched further.
- **NEAR Intents, Shielded Labs × NoirWallet, Flap, Hinkal (limited).** Only the official requirements were checked: confidential intents in a core flow; a verifiable ZEC flow; a Flap Pool Launch integration; an end-to-end Hinkal flow on BSC mainnet. Not enough evidence for a candidate.

**Can a developer tool win Season 6's Zama track?** Season 6 is "one Special Bounty track: confidential finance on BNB Chain", and the rubric opens with "would the application break if the data were public?". In Zama's December 2025 programme (community forum, "Zama Developer Program – December 2025 Winners"), tooling won Bounty S12, which asked builders to "Build The FHEVM Example Hub" (1st, $5,000: fhEVM Hub; 2nd, $3,000: FHE Hub), while builder-track winners were products such as Legacy Vault, a self-custody inheritance solution. Season 3's first-place builder entry was "Confidential Safe Wallet: Multisig Treasury Management". Conclusion: a pure developer CLI is a poor fit. A holder- and treasury-facing confidentiality control panel, with an FHE disclosure contract and a verifiable engine underneath, is the best fit available for your preferred kind of project.

---

## 5. The candidates

### A. Sightline: an exposure map and fixer for ERC-7984 (Zama), the winner

- **Problem:** a holder cannot see, in one place, (1) operators who can move any amount until their expiry, (2) decryption delegations they granted, per contract or wildcard, (3) token observers who see every balance, (4) third parties holding permanent `Allowed` grants on their balance or transfer handles, and those parties' re-shares, and (5) handles made publicly decryptable. Revoking an operator or a delegation does **not** remove access to handles already granted.
- **Target user:** treasurers and operations staff at companies or DAOs holding cUSDT/cUSDC; secondarily, wallet teams and dApp developers checking that their "who can decrypt" claims are true.
- **Existing solutions:** SDK calls to check one known pair; TokenOps operator helpers; Blockscout transfer indexing; revoke.cash for ERC-20/NFT/Permit2.
- **Missing capability:** listing every permission for an address from history (event scanning is required), with transitive re-shares, residual exposure, exactness proof and fixes.
- **Why now:** Goldsky's ERC-7984 support is "live on Ethereum mainnet, Sepolia, and on BNB Smart Chain testnet" (Goldsky on X), and every Goldsky customer needs holders to grant delegations; Zama's December 15 announcement puts BSC mainnet in Q1 2027 (a target, not a confirmed date); delegated decryption is Zama's institutional pitch.
- **Architecture:** viem log fetcher (ACL `Allowed`, `AllowedForDecryption`, `DelegatedForUserDecryption`, `RevokedDelegationForUserDecryption`; token `OperatorSet`, `ConfidentialTransfer`; wrapper observer calls) → deterministic reducer → exposure graph → verifier using `isOperator`, `isAllowed(handle, account)` and the delegation expiry/`isDelegated` views → JSON report bound to a SHA-256 hash → static site with wallet actions through `@zama-fhe/sdk` → ScopedDisclosure Solidity contract.
- **Sponsor integration:** the Zama ACL, the Zama SDK (user decryption, `decryptBalanceAs`, delegation calls) and FHE computation in ScopedDisclosure. Without Zama encryption there is nothing to map.
- **Demo:** section 10.
- **Acceptance criteria:**
  - 0 mismatches against view functions at ≥10 checkpoints and ≥1,000 sampled (handle, account) pairs;
  - all 5 planted exposures detected;
  - corrupting any single event makes `verify` fail;
  - a fresh clone reproduces the report hash;
  - after revoke, the delegate's `decryptBalanceAs` fails;
  - the ScopedDisclosure total decrypted by the auditor equals the sum of the period's transfers, and the auditor cannot decrypt any single transfer.
- **Feasibility:** high for the read and verify core; medium for ScopedDisclosure.
- **Competition:** none direct found (section 6).
- **Commercial potential:** wallet and explorer integrations, an ecosystem grant, security reviews for treasuries. Unproven.

### B. PoolLens: an exit-linkability preflight for Privacy Pools v2 (Privacy Pools track), runner-up

- **Problem:** on BNB Chain's young v2 pool, withdrawing a distinctive amount soon after depositing it can be uniquely linkable. Users are not warned.
- **Prior art:** Tutela (Tornado Cash: five heuristics; "42.8k potentially compromised transactions over 97.3k" deposits) and Cristodaro et al. (address-reuse and FIFO timing heuristics on Ethereum, BSC and Polygon, linking "over $2.3 billion" of withdrawals). Neither covers v2's shared multi-asset pool.
- **Build:** replay pool history and score a planned withdrawal (amount uniqueness, timing window, address reuse) before executing it through the v2 SDK.
- **Weaknesses:** a $2,500 prize; mainnet funds and proving; ASP approval timing; privacy-sensitive framing that needs care.

### C. SealedBooks (Zama). Rejected; see section 2.

### D. MixProof (Nym). Rejected: the whitespace is gone (nine or more equivalent entries).

### E. "Claims vs chain" checker for FHEVM dApps. Folded into Sightline as `sightline check <contract> --claims claims.yaml`. On its own it is a developer tool, which section 4 shows fits the Zama rubric poorly.

---

## 6. Competitor tables for the top three

**Sightline**

| Competitor | Product | Actual functionality | What it does well | What it cannot do | Our differentiation |
|---|---|---|---|---|---|
| Zama SDK (open-source tool) | `sdk.delegations`, event decoders, `isOperator` | Grant, revoke and query one known (delegator, delegate, contract) pair; decode ACL events | Official, correct primitives | No listing; cannot tell revoked from never-set without events; no observers or handles | Full history scan, graph, exact verify |
| TokenOps SDK (open-source/commercial) | `setOperator`, `revokeOperator`, `isOperator`; parses `Allowed` for its own flows | Operator management inside TokenOps flows | Clean operator UX | No delegations, observers or residual view | All five exposure classes |
| Blockscout (commercial explorer) | ERC-7984 token type, transfers, "FHE operations" tab | Indexes transfers and FHE operations | Public explorer reach | No permission view or revoke found | Holder-centred exposure and fixes |
| revoke.cash (commercial) | Approval dashboard on "more than 100 supported chains" (Revoke.cash Q4 2025 update) | ERC-20, NFT and Permit2 approvals | Proven category and UX | No ERC-7984 support found | Same job for confidential tokens, plus read rights |
| approval-audit (open source) | Read-only ERC-20/NFT/Permit2 scanner | Logs plus `eth_call` current state | Same reconstruct-then-confirm method | Not ERC-7984 | Applies the method to the ACL and operators |
| vaultlint, BootNode skill (open source) | Static FHE rules, e.g. FHE-ACL-GRANT | Source-code analysis | Catches bugs before deployment | No on-chain state | Runtime and deployed truth |
| ciphervault, Veil (current entries) | Own-vault revoke; static exposure table | App-specific | Shows awareness of the problem | Not general, not verified | General and verified |
| L2BEAT privacy review (research/reporting) | Token-level risk notes | Lists KMS, observer and upgrade risks | Authoritative framing | Not per holder | Per-holder, actionable |

**PoolLens**

| Competitor | Product | Actual functionality | What it does well | What it cannot do | Our differentiation |
|---|---|---|---|---|---|
| Tutela (research prototype) | Tornado Cash anonymity tool | Five heuristics, clustering | Proven heuristics | Tornado only; old data | v2 BNB pool; preflight before the action |
| Cristodaro et al. (research) | Cross-chain clustering study | FIFO and timing heuristics | Large empirical base | Not a tool; Tornado only | Live score plus SDK execution |
| SaltoPay, Kuitansi, ephemeral-pay, VeilPool (current entries) | Payroll, invoices, stealth payouts | Use the v2 SDK | Real SDK flows | No linkability scoring seen (README only) | Measures leakage |

**SealedBooks**

| Competitor | Product | Actual functionality | What it does well | What it cannot do | Our differentiation |
|---|---|---|---|---|---|
| Goldsky (commercial) | `zama.decrypted_transfers` | Decrypted ERC-7984 stream via delegation, BSC testnet included | Production data layer | No roll-forward UI | Thin: only a roll-forward |
| Crypto accounting vendors (commercial) | Subledger reconciliation | Public-chain roll-forwards (advertised) | Auditor-familiar outputs | No ERC-7984 support found | Temporary at best |
| SealedPay and five or more others (current entries) | Auditor totals | Total-only ACL grants | Already working demos | No completeness check | Completeness, which section 2 shows has little value |

---

## 7. Demand evidence for the finalists

**Sightline: demand inferred, not validated.**

1. **Who has the problem?** Every ERC-7984 holder who has granted an operator, a delegation (for example to Goldsky) or an auditor grant, and every holder of a token with observers. The design facts are verified. That people actually hold such grants on BSC is unverified: the chain is testnet only.
2. **How do they solve it today?** Per-pair SDK calls, if they know which pair to check. Otherwise they don't.
3. **Cost?** Today, mainly risk. An operator can take the whole balance. A leaked Goldsky-style delegate key exposes every delegator's amounts. An auditor can re-share forever.
4. **If unsolved?** Silent loss of confidentiality, which cannot be undone for handles already granted, and full-balance theft through stale operators.
5. **Are people actively searching?** In the analogous market, yes: Revoke.cash's Q4 2025 update lists "more than 100 supported chains", and Scam Sniffer's 2025 report (January 3, 2026) counted "$83.85M across 106,106 victims", with "Permit/Permit2 signatures" accounting for "38% of large-case losses" ($8.72M across three cases above $1M) and the largest single theft "$6.5M via Permit signature". For ERC-7984 specifically, the only signals found come from the ecosystem itself: Zama tells wallets to show operators with one-tap revoke, and OpenZeppelin has added amount-based limits for ERC-7984 operators (PR #445). No user complaints were found.
6. **Paid products for the same pain?** Approval managers and wallet-security tools exist for ERC-20. None covers ERC-7984.
7. **Design partners?** Candidates: Goldsky (its delegate model needs users to manage delegations), TokenOps, Blockscout, CMTA (CMTAT-Confidential), L2BEAT's privacy team, Zama devrel, wallet teams adding ERC-7984, and hackathon builders whose READMEs list "who can decrypt" tables.

**Message to send this week (Goldsky, TokenOps, Blockscout, CMTA, L2BEAT privacy, Zama devrel at developer@zama.org, two wallet teams, three hackathon builders):**

> "I'm building Sightline, an open-source scanner for Zama ERC-7984 tokens. For any address it lists who can move the tokens (operators), who can read the amounts (delegations, including wildcard; observers; anyone allowed on the holder's handles, and anyone they re-shared to), and what stays readable after a revoke. It checks its output against the chain's own view functions with zero tolerance, and offers one-click revoke. Two questions: (1) Have you or your users had to work out 'who can decrypt this?' by hand? (2) Would you link to, embed or test a tool like this before BSC mainnet? A one-line reply helps."

**Replies that confirm:** "users ask us this"; "we'd link or embed it"; "send us the report for our token"; a Goldsky reply about delegate hygiene. **Replies that kill or reshape:** "the Zama app or Blockscout ships this in January"; "delegations and operators are always app-managed and short-lived". On a kill reply, keep the verifier and shift the framing toward the developer "claims vs chain" check, still in the same project.

**PoolLens: partly validated.** The v2 threat model itself warns about quiet pools. Academic work quantifies linkage. There is no direct user request for v2 on BNB. **SealedBooks: unvalidated, with no buyer until mainnet.**

---

## 8. Scores with evidence (your weights)

| Criterion (weight) | Sightline | PoolLens | SealedBooks | MixProof |
|---|---|---|---|---|
| Real problem and pain (20) | 13: design risks verified; user pain inferred | 13: threat model plus research | 8: auditors' real risk is off chain | 9 |
| Whitespace (20) | 16: no shipped equivalent found | 13: no v2 tool found; strong prior art | 6: Goldsky plus 5+ entries | 3: 9+ entries |
| Real-world utility (15) | 11 | 11 | 7 | 8 |
| Technical innovation (15) | 11: transitive and residual exposure, exact verify | 10 | 9 | 6 |
| Track suitability (10) | 7: fits "who can decrypt"; risk of being seen as a tool | 7 | 8 | 9 |
| Demo potential (10) | 9: live revoke and failed decrypt | 8 | 7 | 8 |
| Feasibility (10) | 8 | 6: mainnet, proofs, ASP | 7 | 9 |
| **Total** | **75** | **68** | **52** | **52** |

---

## 9. Final comparison table

| Project | Problem strength | Novelty | Competition | Utility | Feasibility | Overall verdict |
|---|---|---|---|---|---|---|
| **Sightline (Zama)** | Medium-high (design-level, verified) | Meaningful differentiation | None direct found | High for holders and wallets | High (core), medium (FHE module) | **Build** |
| PoolLens (Privacy Pools) | Medium-high | Moderate (Tutela lineage) | Low in track | Medium | Medium | Runner-up; do not build |
| SealedBooks (Zama) | Low-medium | Low | High | Low until mainnet | Medium | **Abandon** (keep only the FHE total) |
| MixProof (Nym) | Medium | None left | Saturated | Medium | High | Reject |

**Why abandon SealedBooks:** it does not survive Level B (Goldsky), Level A (auditor totals everywhere) or Level C (completeness is a wallet-inventory problem). Sightline keeps its one durable idea, disclosing a total instead of the stream, and makes that idea the fix in a product whose core problem is real and not yet addressed.

---

## 10. Roadmap

**Stack:** TypeScript + viem CLI; Foundry (fhevm-foundry-template) for ScopedDisclosure; `@zama-fhe/sdk` with the bscTestnet preset; static site (Vite) on GitHub Pages; a Claude Code skill wrapping the CLI. BSC testnet ACL `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` (consistent across many entries' READMEs; confirm against docs.zama.org on day 1); cUSDCMock `0xbD875FBC6048461f703691793049Da082CeF9e78`; registry `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43`. Sepolia ACL `0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D` and Ethereum mainnet ACL `0xcA2E8f1F656CD25C01F05d0b243Ab1ecd4a8ffb6` come from a docs extract whose page has since moved; re-confirm both.

**Components:**
1. `fetch`: range-chunked `eth_getLogs` with a contiguous block-coverage proof.
2. `reduce`: a pure function from events to state.
3. `map`: the five exposure classes plus transitive closure over `Allowed(caller, account, handle)`.
4. `verify`: view-function parity plus a hash.
5. `fix`: revoke operator (`setOperator(x, 0)`); revoke delegation (sent from the delegator's own wallet).
6. `ScopedDisclosure.sol`: the holder grants period handles to the contract → FHE sum → `FHE.allow(total, auditor)`.
7. Web UI.

**Riskiest assumptions, tests and dates (fallbacks stay inside Sightline):**

| # | Assumption | Exact test | Pass by | Fallback |
|---|---|---|---|---|
| R1 | Complete ACL and token logs can be pulled for chain 97 from the deploy block | Download everything; coverage check shows no gaps; event counts match BscScan for 3 sample blocks | Thu, Dec 24 | Scope by indexed holder/delegator topics; BscScan API |
| R2 | The rebuild matches the chain exactly, including the wildcard nuance | ≥10 checkpoints and ≥1,000 (handle, account) samples, 0 mismatches; fixtures for wildcard and revoked-vs-never-set | Mon, Dec 28 | Mark unverifiable fields "event-derived" and verify the rest |
| R3 | Exact ACL event signatures and indexing | Read the ACL ABI; decode 100 real logs. (Sources conflict on whether `handle` is indexed in `Allowed`.) | Thu, Dec 24 | Decode both layouts |
| R4 | An EOA can call `ACL.allow(handle, ScopedDisclosure)`, and summing ≥20 handles fits per-transaction FHE limits | Live on chain 97: grant, sum, auditor decrypts the total and is denied a single transfer | Wed, Dec 30 | Sum in batches; else receive payments via `confidentialTransferAndCall` into a disclosure account; last resort ships read + verify + revoke only |
| R5 | Browser revoke and delegated decryption work on chain 97 | Delegate's `decryptBalanceAs` succeeds, then fails after revoke | Sun, Jan 3 | CLI-driven demo with viem |

**Milestones:** Dec 24 R1/R3 · Dec 28 R2, anti-tautology suite · Dec 30 R4 · Jan 3 R5 and fix flows · Jan 8 (Fri) web UI and Sepolia read-only run · Jan 10 (Sun) feature freeze · Jan 11–13 documentation, threat model, video, X thread · **submit Thu, Jan 14** (deadline Fri, Jan 15, 23:59 UTC = Jan 16, 05:29 IST).

**Go/no-go:** if R1 or R2 has not passed by Dec 28, cut Sepolia and the transitive closure and ship chain-97 operators and delegations, verified. If R4 fails by Dec 30, take its fallback the same day.

**Cut list, in order:** Sepolia/mainnet run → Claude Code skill → claims-vs-chain mode → transitive closure beyond one hop → UI polish. **Never cut:** verify, the anti-tautology tests, the live revoke.

**Testing:** reducer unit tests; property tests (random event order within a block must not change state); Foundry tests for ScopedDisclosure under the FHEVM mock and then live; golden report hashes in CI.

**Three-minute demo script:**
- **0:00–0:20.** "Amounts are encrypted. But who can read them, and who can take them?" Show the OpenZeppelin quote that an operator can "take all of your tokens".
- **0:20–1:05.** Scan a seeded treasury. Five findings: a stale operator; a wildcard delegation that a per-contract check misses; a Goldsky-style delegate; an auditor who re-shared one handle; an ex-delegate with residual access to N historical amounts.
- **1:05–1:35.** `sightline verify`: 0 mismatches, plus the hash. Corrupt one event and get FAIL.
- **1:35–2:20.** Revoke live. The delegate's decrypt now fails. Replace blanket audit access with ScopedDisclosure: the auditor decrypts the Q4 total only. The map shows the auditor's exposure falling from every handle to one.
- **2:20–2:50.** Read-only scan of a real Sepolia address. Point out that previously granted reads persist after any revoke.
- **2:50–3:00.** Who it is for, and the path to BSC mainnet.

---

## 11. Unverified points: what to ask, whom, and when

- **HackQuest gallery contents:** unreadable (JavaScript-rendered). Re-check by hand Dec 23 and Jan 10 for a permissions scanner.
- **BNB builder Telegram/Discord:** not read. Ask on Dec 23 whether anyone is building an ERC-7984 permissions tool.
- **Etherscan/BscScan, L2BEAT and the Goldsky UI:** not checked for permission views. Check Dec 23.
- **EOA `ACL.allow` on chain 97:** inferred yes from CMTA's README and the ACL interface. Test live by Dec 30 (R4).
- **Per-transaction FHE (HCU) limits:** unverified. Ask at Zama office hours or developer@zama.org by Dec 27, and test by Dec 30.
- **ACL event layouts, and the wildcard constant name (`WILDCARD_CONTRACT` vs `WILDCARD_DELEGATION_ADDRESS`):** confirm from the ACL source by Dec 24.
- **Whether Zama judges will treat a holder-security product as "confidential finance":** ask Zama devrel by Dec 27, pitching it as a treasury confidentiality control panel with FHE scoped disclosure.
- **Accounting vendors' ERC-7984 plans (Cryptio, Bitwave, Request Finance):** not found; low priority now that SealedBooks is dropped.
- **Janus's UHI11 win:** self-reported; not independently verified.
- **Judges:** none published for any track.
- **Multi-track awards:** no official source allows them. Enter Zama only.