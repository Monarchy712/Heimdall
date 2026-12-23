# Verification ledger

Checked on 22 Dec 2026. "Deployed" means read from chain 97 at block 149,939,134 or later with `npm run heimdall -- facts` (saved in `reports/facts.json`).

Short names: **forge** = `dependencies/@fhevm-forge-0.14.1/src/_host/_internal`, **sol** = `dependencies/@fhevm-solidity-0.14.9`, **OZ master** = OpenZeppelin/openzeppelin-confidential-contracts at `bc5919b`, **wrapper** = the verified source of the deployed cUSDCMock implementation `0xc2200ccdb8900a7678f0223528536332c2496795` (Sourcify, runtime exact match).

## Facts from the brief

| # | Fact | Status | Evidence |
|---|---|---|---|
| 1 | Chain 97 ACL `0x9Adac873…ac36`, KMSVerifier `0x1F7CAD0c…cdcB` | CONFIRMED | `sol/config/ZamaConfig.sol:124`; SDK 3.10.0 `chains.bscTestnet`; both have code on chain |
| 2 | Registry `0x84c5B966…Db43`, relayer `https://relayer.testnet.zama.org` | CONFIRMED | SDK `chains.bscTestnet`; the registry has code; the relayer answers HTTP 200 on `/v2/keyurl` |
| 3 | cUSDCMock `0xbD875FBC…9e78`, USDCMock `0xf468c93b…24dc` | CONFIRMED | Deployed: "Confidential USDC (Mock)", 6 decimals, and `underlying()` returns that USDCMock |
| 4 | The four ACL event signatures, with `handle` not indexed in `Allowed` | CONFIRMED | `forge/interfaces/IACL.sol:42-65`; all topics are in the deployed implementation's bytecode; 1,657 real logs decoded with no unknown event. Sample `Allowed` in tx `0xeeb31581f968a759a9ae46f68f2f06315454163e1f05883eb3614c090a978725`: 3 topics, 32 data bytes |
| 5 | The six ACL view functions | CONFIRMED | `IACL.sol:83-105`; selectors are in the deployed bytecode |
| 6 | Wildcard address `0xFFfF…FFfF` | CONFIRMED | Deployed `WILDCARD_DELEGATION_ADDRESS()` returns it |
| 7 | The ACL is shared, and logs cannot be filtered by handle | CONFIRMED | Follows from 4; 20 distinct `Allowed` callers in 9,000 blocks |
| 8 | Proposed scan: follow grants by filtering on caller until nothing new appears | **WRONG** | On a real holder it missed 19 of 663 grants (`reports/p1-filtered-scan.json`). See correction B. It also ignored delegations made by accounts other than the holder: see correction A |
| 9 | Two OpenZeppelin event layouts | CONFIRMED | Older layout in npm 0.3.1, 0.4.0 and 0.5.3 (`IERC7984.sol:14,17`); newer one only on OZ master (`IERC7984.sol:15,18`). cUSDCMock uses the older: 74 transfers and 5 `OperatorSet` decoded, e.g. tx `0xe29697c5f63bc7505da8768142a5c11c349ba88ee28c19ca7678cf2968ffc97a` |
| 10 | The SDK's `isDelegated` checks the wildcard for a known pair | CONFIRMED | SDK 3.10.0 `dist/esm/index.js`, `getStatus`: reads the pair's expiry and the wildcard's, and returns whichever is active |
| 11 | Direct `allow()` grants are permanent | CONFIRMED | No function removes a grant (`IACL.sol:69-113`). Live: it survived everything a holder can do (GATE 1, test f1) |
| 12 | `ERC7984ObserverAccess` grants its observer balance and transfer handles; removal does not undo them | CONFIRMED | OZ master `ERC7984ObserverAccess.sol:33,59-65`. Live: an ex-observer still decrypts old amounts (GATE 1, test f2). **This does not describe cUSDCMock**: see correction A |
| 13 | Delegation is a separate record that revoking ends | CONFIRMED | `revokeDelegationForUserDecryption`, `IACL.sol:109`. Live: access ends at the revoke's block (GATE 1, test e) |
| 14 | npm's latest `@fhevm/solidity` (0.13.4) has no chain 97 config | CONFIRMED | No chain 97 branch in its `config/ZamaConfig.sol`; `sol/config/ZamaConfig.sol:33` has one |

## Corrections and additions

**A. cUSDCMock's observers are delegations, not `allow()` grants.** `ConfidentialWrapper._addObserver` makes the token contract delegate to the observer for the wildcard address with no expiry (`wrapper src/wrapper/ConfidentialWrapper.sol:393-403`). So the delegator is the token, not the holder, and removing the observer revokes the delegation. A scan of the holder's own delegations would miss it. ADR-004 widens the scan. The token has no observers today: `observers()` returned an empty list.

**B. The caller-filtered scan misses real grants, so Heimdall must scan the whole ACL (ADR-005).** A contract can receive transient access to a handle, which emits no event, and then allow itself permanently. The caller of that grant is the contract itself, so a search that starts from known accounts never reaches it. All 19 missed grants are self-grants of this kind, by two contracts. Example: tx `0xd9daf4fb6eaa62011840d93c434b79d0866fd8d056c0f2e8c3de0fc13b8c6ebe`, where `0x8Ba74fa6F49b448EdfF56E4EeCFA9bDB27C1796b` allows itself on an amount of holder `0x45f1445C…ed7d`. Filtering would not save much anyway: RPC limits are on block range, so every pass costs as many calls as a full scan.

**C. The newer token layout changes more than events.** `isOperator` returns `(bool, euint64)` instead of `bool` (OZ master `IERC7984.sol:47`), so verify must use the right ABI per token. A limit of `~0` means no limit (`ERC7984.sol:43`). A real limit is itself an encrypted handle that the holder and operator can read.

**D. The library has a native sum.** `FHE.sum(euint64[])` (`sol/lib/FHE.sol:7535`). It takes at most 60 amounts, so the balanced tree is better for long periods.

**E. Limits on one transaction, deployed:** 20,000,000 homomorphic compute units in total and 5,000,000 along one dependency chain (HCULimit v0.5.0 at `0x7bDfa66E82659de3e47C6bc69E97B82f7142441E`). The per-block cap is the uint48 maximum, so there is none in practice.

**F. The ACL has `multicall`** (`IACL.sol:100`), so a holder can allow many handles in one transaction. Live: 100 amounts in tx `0x95b5c3d7817f654d8dfd3d4ce94039539fdf61170838488ed9c47cf64e1b524a`, 3,143,405 gas.

**G. Short delegations are accepted.** The deployed ACL accepted a 10-minute expiry in a simulated call, while the SDK rejects anything under one hour.

**H. The report's wildcard constant:** the ACL calls it `WILDCARD_DELEGATION_ADDRESS`; the SDK and the wrapper call it `WILDCARD_CONTRACT`.

**I. Anyone can mint USDCMock.** `mint(address,uint256)` succeeded in a simulated call from an arbitrary address, so test tokens need no faucet.

**J. `isHandleDelegatedForUserDecryption` resolves a wildcard delegation by itself.** It returned true for one contract while only a wildcard delegation was active (GATE 1, test e, wildcard run).

**K. Three places can refuse a read, and the page tells them apart.** Zama's SDK asks the ACL first (`DelegationNotFoundError`, `DelegationExpiredError`, `NotEntitledError`). One layer deeper, `@fhevm/sdk` asks again (`core/host-contracts/checkDelegation.ts:125`, "is not delegated by"). Last comes the relayer, with the label `not_allowed_on_host_acl`. In every live refusal of P5 the SDK's own check refused first, so the request never reached the relayer (`reports/p5-live.json`). The relayer's refusal was seen live in P4 (`reports/p4-fix.json`), and the page's text for it is tested with a recorded answer.

**L. The SDK stores decrypted amounts.** `@zama-fhe/sdk` 3.10.0 puts them in the store it is given, under keys that begin with `zama:decrypt`. After live reads in Chrome and Firefox, no amount was in localStorage, sessionStorage, IndexedDB, the address or the console (`web/app/read.ts`, `reports/p5-live.json`).

**M. The SDK needs `data:` in the content security policy.** It loads a small `data:` address with `fetch` before it decrypts. A `data:` address reaches no host.

**N. PublicNode is a pool, and its machines differ.** At 17:20 UTC it answered `pruned history unavailable` (code 4444) for everything older than about 20,000 to 30,000 blocks, in 6 of 6 requests. Ten minutes later, 200 of 200 requests on fresh connections got events from up to 200,000 blocks back. 600,000 to 10,000,000 blocks back it refused, with an error and never with an empty list. thirdweb and Sentio returned the same number of events as our history at all five ages. PublicNode also answers HTTP 429 after about 2 page visits within a few seconds. One visit takes about 10 requests and 3 s; throttled, it took 10 to 39 s, with the same result.

**N2. PublicNode's limits, measured again on 23 Dec 2026, 22:20 to 22:50 UTC.** At most 10 contracts in one question ("A maximum of 10 addresses is allowed", HTTP 403) and 10,000 blocks. 300 questions within 5 s passed, 530 did not (107 refused), and 45 s later it still refused. All token events of all 422 contracts in blocks 150,207,270 to 150,217,269: 90 events, 56 KB. The busiest 10,000 blocks of the whole history hold 753 token events.

**O. thirdweb has a daily allowance per address.** At 17:47 UTC, 27 of 30 requests got HTTP 429 with `Retry-After: 22407`, which is midnight UTC. viem's transport waits as long as this header says (`node_modules/viem/_esm/utils/buildRequest.js:131-137`).

## RPC findings (22 Dec 2026)

- **`RPC_BSC_TESTNET` serves logs and archive state back to the ACL's deploy block, but not at all times.** From about 09:46 UTC, for at least four minutes, it answered old requests with "pruned history unavailable". Then it recovered and answered every one: 180 of 180 single queries, 245 of 245 single and batched queries, 5 of 5 `heimdall rpc probe` runs, and the whole scan below. Pruned answers are therefore retried, not treated as final (ADR-003).
- **No silent failure was seen.** Where it returned an empty list, a second public endpoint returned the same. Six old windows were compared, and all six matched.
- **ACL deploy block: 139,783,775** (30 Oct 2026, 09:45 UTC). The configured RPC confirms code at that block and none one block earlier.
- **Log range:** 10,000 blocks per call.
- **It had a second bad spell on 22 Dec**, during GATE 1, and failed `heimdall rpc probe` again.
- **`RPC_BSC_TESTNET_2` (NodeReal) passed the same history check** and serves 50,000 blocks per log call, so a full scan takes 204 calls.

- **A token-level reader can read every holder's amounts, although Zama's SDK refuses the obvious request** (live, 22 Dec 2026, `reports/p3-seed-readers.json`). The token delegates for every contract, so the delegator is the token. The SDK (`@fhevm/sdk` 0.13.9) refuses a request whose delegator equals `contractAddress`, and the relayer fails on it too. But a wildcard delegation covers any address that has access to the amount. With the holder's own address as `contractAddress`, the reader gets the amount. So the ACL's answer is the one that counts, and Heimdall reports it.
- **Two keyless public endpoints of other companies keep full state** (31 URLs asked, 22 Dec 2026): `bsc-testnet.rpc.sentio.xyz` and `97.rpc.thirdweb.com`. Both return the ACL's code at its deploy block and none one block earlier, run a contract at block 142,000,000, and serve old receipts and block receipts. Sentio takes about 2,000 access checks per call, thirdweb 8,000. thirdweb limits log queries to 1,000 blocks; Sentio answered them with rate limits. See ADR-012.

**P. A fourth keyless provider, OnFinality** (`bnb-testnet.api.onfinality.io/public`, 23 Dec 2026). It answers `eth_getLogs` over 10,000 blocks for any contract, 200,000 and 1,000,000 blocks back. Compared with the true list for blocks 150,009,221 to 150,050,788: 11,114 events, 0 different, 12 questions, 18 s. Its own headers say 300 questions a day and 1 a second (`x-ratelimit-limit-day`, `x-ratelimit-limit-sec`). With a pause of 0.7 s it answered every question; with 0.3 s it refused some.

**Q. What one run of the data job asks** (counted in the job's own process, 23 Dec 2026):

| New blocks | Sentio | thirdweb | PublicNode | OnFinality | Time |
|---|---|---|---|---|---|
| 1,273 | 745, none refused | 32, 7 refused | 41, none refused | 0 | 99 s |
| 35,436 | 717, none refused | 454, 315 refused | 22, none refused | 0 | 338 s |
| 3,922, thirdweb really used up | 111, 2 refused | 2, both refused | 12, none refused | 49, none refused | 66 s |
| 67,580, thirdweb and OnFinality really used up | 2,114, 6 refused | 4, all refused | 1,535, 11 refused | 106, 18 refused | 433 s |

On GitHub, run 51279136452 needed 732 s for the data. On this computer, 6,002 new blocks took 477 s that day, about 4 minutes of them waiting for OnFinality, which had no requests left.

Which addresses are contracts: 2,576 addresses that were none yet cost 3 questions for each provider (PublicNode 0.8 s, Sentio 1.5 s, OnFinality 3.7 s). One address had got its code later: none at block 150,060,000, 2,840 bytes at block 150,100,472 (Sentio, 23 Dec 2026).

Most Sentio at once: 262 questions in 10 s, none refused. If thirdweb is used up, OnFinality gets 49 to 70 questions, so its 300 a day are enough for four such runs from one address. After that PublicNode confirms alone, as before.

## Scan cost, measured

| Scan | Blocks | Calls | Logs | Time |
|---|---|---|---|---|
| Full ACL history | 10,156,213 | 1,016 (0 failed) | 166,923 | 151 s, 7.5 MB compressed |
| Caller-filtered search for one holder | 600,000 | 420 in 6 passes (0 failed) | 19,953 | 34 s |
| The same search over all history | 10,156,213 | about 7,100 (calculated) | | |

Over the full history the filtered search would need about 7 times the calls of a full scan, and it would still miss grants.

All 166,923 events decode with no unknown type, no duplicate and none out of order (`reports/p1-acl-history.json`): 150,579 `Allowed`, 16,141 `AllowedForDecryption`, 149 delegations, 46 revocations and 8 administrative events. **No wildcard delegation had been made on chain 97 before our own test (e)**, and cUSDCMock has never made a delegation. Those demo cases have to come from the seeded treasury.

Volume is growing: the last 9,000 blocks held about 1,650 events, against 148 per 9,000 blocks on average since deploy.

## Local limits for one summing transaction

From `forge test --match-contract SumSpikeLimits -vv`, on a local stack with the same contract versions and limits as chain 97. **Confirmed live: the same three numbers** (GATE 1, test d).

| Strategy | Most amounts in one transaction |
|---|---|
| Sequential adds | 31 |
| Native `FHE.sum` | 60 |
| Balanced tree of adds | 124 |

## The tape (P2)

`heimdall tape check`; the figures are in `data/tape/manifest.json`.

| Fact | Value |
|---|---|
| Pinned block | 149,947,527, `0x25b6c4f712d823d655a379aef277da83307c3f110f7a2c8053f4d279276422be` |
| Events | 184,378: 169,380 from the ACL and 14,998 from token contracts |
| ACL events | 152,933 `Allowed`, 16,228 `AllowedForDecryption`, 156 delegations, 53 revocations, the rest administrative |
| Same ACL events from the second provider | 169,380 of 169,380, 0 different |
| Recent token events from a third provider | 10,917 of 10,917 over 1,493,753 blocks, 0 different (`reports/p2-public-compare.json`) |
| Handles and accounts | 74,774 and 3,391 |

- **The second of expiry differs.** A delegation is already over when the block time equals its expiry: `isHandleDelegatedForUserDecryption` is true one second before and false at that second (three expired delegations, blocks 142,672,775 to 142,672,776, 142,675,805 to 142,675,806 and 142,486,661 to 142,486,662). An operator is still active in that second (`ERC7984.sol:100`, `block.timestamp <= until`).
- One token emits the older transfer event with the amount in the data instead of the topics (245 transfers, `0xe1591c22…`).
- Four contracts emit about 4,078 transfers whose amounts the ACL has never seen. Heimdall counts them separately, because nobody can read them through the ACL.
- Two unrelated tokens can get the same handle: both minted the same amount in one block (`0x3c2b057e…`, tx `0xf2ce9afe…`). Ownership therefore depends on who gave the access, not on the handle alone (ADR-009).
- `RPC_BSC_TESTNET` also answers "not found" for real, old transactions, for up to a minute or two. While one process got nothing, another received the same receipts, so it depends on which of its nodes answers. Bundling requests makes no difference. `verify` asks again in rounds and keeps what it got.
- `RPC_BSC_TESTNET` keeps state for about 10,000 blocks and often refuses older logs. `RPC_BSC_TESTNET_2` serves both, but takes about 9 s for 8,000 access checks, against 0.4 s.

## The source of ScopedDisclosure version 2 (23 Dec 2026)

- **Sourcify has verified it,** creation and runtime code, without a key: `https://repo.sourcify.dev/97/0x1AA5AF7Cf5B5f083d06FeE35f062571f86F26b88`, match number 63002668. Compiler 0.8.27, optimizer 800 runs. The code on the chain (5,403 bytes) and the input of the creating transaction `0x684841765784e4eb2c235cf5ad263f177406ba62513409b348eeca3186043d99` are byte for byte the build of this repository.
- Our build adds no metadata hash to the bytecode (`foundry.toml`), so Sourcify calls it a "match", not an "exact match". An exact match also proves the comments and file names. Here only the code is proven.
- Sourcify passed the source on to BscScan. We could not read the result there: the site refuses automated requests, and its API needs a key.
- The access list and cUSDCMock on testnet have one owner, the contract `0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17`, and both sit behind a proxy (`owner()` and the ERC-1967 slot, block 150,033,549).

## Not verified

- The deployed ACL, HCULimit and executor implementations have no verified source on Sourcify, and `github.com/zama-ai/fhevm` is not public. Their versions (ACL v0.5.0, HCULimit v0.5.0, FHEVMExecutor v0.6.0) match the ones bundled in `@fhevm-forge` 0.14.1.
- Whether decryption can be requested without Zama's public relayer. Test (e) measured the relayer's answers.
- Derived values: an account that can read an amount can compute a new handle from it and share that one. Heimdall follows handles, not computations, so it does not see this (`docs/THREAT_MODEL.md`).
