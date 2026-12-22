# Tasks

Format: `- [ ] ID task (evidence)`. Phases and gates are in `docs/PLAN.md`.

## P0 Setup, 22 Dec
- [x] P0-T1 Toolchain: `npm run lint` exits 0; `forge test` gives `3 tests passed, 0 failed, 0 skipped`
- [x] P0-T2 Fetcher, range ledger, hashing and logging adapted from Janus: `cli/test/logs.test.ts`
- [x] P0-T3 Decoders for the ACL and both token layouts: `cli/test/abi.test.ts`
- [x] P0-T4 Fact ledger: `heimdall facts` exits 0, 1,657 real ACL logs decoded
- [x] P0-T5 Docs

`npm test`: `Test Files 4 passed (4)`, `Tests 21 passed (21)`.

## P1 Live spikes
- [x] P1-T1 RPC probe and history guard: `heimdall rpc probe` exits 0, 5 of 5 runs. The RPC has bad spells (ledger, "RPC findings")
- [x] P1-T2 Decoded all 166,923 ACL events since deployment, none unknown. cUSDCMock uses the older layout
- [x] P1-T3 Full scan: 1,016 calls, 151 s. Filtered scan on `0x45f1445c…ed7d`: missed 19 of 663 grants, so it is rejected (ADR-005)
- [ ] P1-T4 Wallets generated. **WAITING** for test BNB on the TREASURY address
- [ ] P1-T5 (a) decrypt own transfer, (b) `ACL.allow` from a wallet, (c) contract sum for the auditor
- [ ] P1-T6 (d) most amounts per transaction. Local result: 31 sequential, 60 native, 124 balanced tree
- [ ] P1-T7 (e) delegate and revoke, (f) permanence of `allow()`

The live steps are written in `cli/spikes/permissions.ts`. Its contract passes 4 tests on the local Zama stack.

**GATE 1: not reached.**
