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
- **Date:** 2026-12-22. **Status:** Accepted; the wildcard case is to be proven live in P1-T7
- **Context:** The brief's scan follows `Allowed` grants. A delegation lets a delegate use the access of its delegator, and any account allowed on a handle can be a delegator. The deployed cUSDCMock implements its observers this way: the token contract makes a wildcard delegation with no expiry (`ConfidentialWrapper._addObserver`).
- **Decision:** After finding the accounts allowed on a holder's handles, collect delegations from **all** of them, the token contract included.
- **Consequences:** One extra log query, filtered by delegator. Without it, a token-wide observer would be missed.

## ADR-005 Scan the whole ACL, not a filtered part of it
- **Date:** 2026-12-22. **Status:** Accepted. Replaces the scan proposed in the brief
- **Context:** The brief proposed following grants by filtering on caller. On a real holder this missed 19 of 663 grants, because contracts with transient access (no event) allow themselves permanently.
- **Decision:** Download every ACL event since the deploy block, and index it by handle locally. Token events are still filtered by holder.
- **Evidence:** `reports/p1-filtered-scan.json`, `cli/spikes/filtered-scan.ts`; full scan: 1,016 calls, 151 s, 7.5 MB compressed.
- **Consequences:** One scan serves every holder. A browser should not repeat it on each visit, so the web app (P5) will need a published snapshot plus a short live scan of recent blocks. The snapshot's size has to be watched, because volume is growing.
