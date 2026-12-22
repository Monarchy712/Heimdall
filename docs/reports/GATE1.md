# GATE 1 report

22 Dec 2026, chain 97. **Decision: GO.** All six live tests pass, and no fallback was needed.

Evidence: `reports/p1-permissions.json`, written by `cli/spikes/permissions.ts`. All wallets are throwaway test wallets, and all amounts were created for the tests.

## Results

| Test | Result | Transactions |
|---|---|---|
| (a) A holder decrypts its own transfer amount | **PASS.** The holder read 1,250.00. An unrelated wallet was refused | transfer `0xcdc6bef68e06322d611d88593c53fa675aa1eac9bf3e0ddb94d76c0e3b386fe9` |
| (b) A wallet calls `ACL.allow` directly | **PASS.** One amount for 58,400 gas, and four in one `multicall` for 155,587 | `0x6a4bd185c524b635e554a76ab2919f56006bc829958cf2893ccebbd043e6c018`, `0xafcdcabf08138c80fb77ced5bef54869808c3a081e57f683f7fbed7a270f88f3` |
| (c) A contract sums amounts, and only the auditor reads the total | **PASS.** The auditor read 6,615.75, the exact sum of five payments | sum `0xec0a2a9f69f94c2138a109ef634df6a0d5a127e6b83688ceffe9718cbbe95a5d` |
| (c) The auditor is refused on every single payment | **PASS.** 5 of 5 refused by the SDK, and 5 of 5 by the relayer when asked directly | |
| (c) The contract refuses a caller without access | **PASS.** Reverted with `CallerCannotRead` | `0xd9679695b9bf9996651f874ac04631e7cdf733494d1dbb91ff4b8f7a37185dc0` |
| (d) Most amounts in one transaction | **Local limits confirmed.** See below | see below |
| (e) Revoking a delegation ends access | **PASS.** Every request sent after the revoke's block was refused | see below |
| (f) A direct `allow()` grant is permanent | **PASS.** The auditor still read the amount after every undo a holder can try | grant `0xc2a74a0a01ab37a3dc59f9b25ae171852bc8c93626c8cefbf7b5f163283edfb7` |
| (f) An ex-observer keeps old amounts | **PASS.** It still read the old amount and balance, and none of the later ones | set `0xeeec6362e9fe149963b405dc4c6438ca53f4151d46effba69ab3c6c83959d71d`, removed `0xedb09ff8831806e2b9b5b047a3fa6c91b92198797f5748c8ac186d3e12729bed` |

## (d) Amounts per transaction

| Method | Most amounts | Gas at the most | Succeeds | Next size fails |
|---|---|---|---|---|
| Sequential | 31 | 935,865 | `0x46a6eb53125554385a9a6bf370d538ceb7603192728881457e7c117724ecef87` | `0xaa83ec3726ffbbbc8c7af5b94b169b80dc8f34b10170ae8b97a39bcbfe735545` (depth limit) |
| Native `FHE.sum` | 60 | 856,701 | `0x28b5714f46215a49e3fea76ca855622cd7c369256eb524af43c22e8d05524326` | `0xbdee908f328d4c9b61c568ddacf048e17ce386d5441fe2376abc9088adb52648` (60 is its built-in maximum) |
| Balanced tree | 124 | 3,402,766 | `0x8b65e577f6e45f8a644cf8efd2be53e41ea67d4c00e97778160fbe02564cc34b` | `0x1fc2d0a67caf7cd89a73d16e8e27c4489f7590d7bb6e1df3e618843086f7fe01` (transaction limit) |

**Safe batch: 100 amounts with the balanced tree**, 2,769,994 gas, tx `0x231f04841261f4c26edc8074dad9656ed100f0d407ce760535108b21ed5efadc`. Allowing 100 amounts to the contract first costs another 3,143,405 gas in one transaction, `0x95b5c3d7817f654d8dfd3d4ce94039539fdf61170838488ed9c47cf64e1b524a`.

## (e) When access ends

The delegate's request was signed **before** the revoke and sent **after** it, straight to Zama's relayer. Each request asked for an amount nobody had decrypted before, so no cache could answer. While the delegation was active the same signed request returned the amount.

| Run | Requests after the revoke | First one sent after the block | Last one | Result | Revoke |
|---|---|---|---|---|---|
| One contract | 19 | 0.07 s | 44.6 s | all refused | `0x5d794222379d65ee9f77760e9fbe915497c62ea61fff9cf5fea7d0b72375c13f` |
| Repeated | 16 | 0.29 s | 11.8 s | all refused | `0xbaca95282e2b366beeb1ebc79fe82d46600645cfcaf121ad420243f4268fc684` |
| Wildcard | 16 | 0.48 s | 19.5 s | all refused | `0x26393e422fcc4ae23b1930e9ddef758b7430abaa707320ca8b6090dc613e5941` |
| Real cUSDCMock payments | 2 | 4.6 s | 24.7 s | both refused | `0x523ec370d51817814286606cb1d6a758860e59df1b002a422667a9d9ec1e3d07` |

**Access ends at the revoke's block, with no measurable delay.** Zama documents about 10 blocks ("a few seconds") for a delegation change to spread, so there is nothing to report privately.

- **Requests already in flight can still be answered.** One sent 2.3 seconds before the revoke's block came back 0.5 seconds after it (`0x07d562f2177d82503baaf6dc2879d4ac5803fd00363163851da9587ddd2e984f`). Requests sent within about half a second before the block returned nothing in 50 seconds.
- **Revoking does not erase what was already read.**
- **Limits of this test:** it measures Zama's public relayer. Times compare this computer's clock with the block's timestamp, so they are accurate to a fraction of a second.

## (f) What was tried to undo a direct grant

1. Revoking it as a delegation: reverts, because there is no delegation.
2. `invalidateDecryptionSignaturesBefore`: `0xba91df4450593ce263a633ad586d54a13229274036ea87c18ffd4846914b8bcd`.
3. Spending the balance, so the token replaces the balance handle: `0xdd02af0b696fb6b02873dbf6d97ddb640b6981460a5b38262ba3e83a45b9c5ba`.

The auditor still decrypted the amount after all three. It had no access to the new balance.

## Changes during the tests

- In a first run, one decrypt 0.6 seconds after a grant was refused by the SDK's own check, and another step stopped for lack of a relayer request. Both steps passed once they waited for the write to be visible on the RPC. The web app must wait the same way after a fix.
- The first pass rule for (e) also counted one request per run that was sent before the revoke's block. Those are now reported separately, as in-flight requests.

## Go/no-go rule

GO needs (a), (b), (c) and (f) to pass and (e) to show that revoking ends access. All hold.

## Risks carried into P2

- `RPC_BSC_TESTNET` keeps having spells in which it refuses old history. `RPC_BSC_TESTNET_2` (NodeReal) passed the same history check, so the two serve as independent sources.
- ACL activity is growing, so the web app needs a published snapshot.
