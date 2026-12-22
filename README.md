# Heimdall

**See who can see.** Heimdall shows a holder of ERC-7984 confidential tokens who can move those tokens and who can read the encrypted amounts. It rebuilds the answer from chain history, checks it against the chain's own view functions, and helps the holder fix problems.

Status: in development for the BNB Privacy Hackathon (Zama track). The command line works: scan, verify, fix and disclose. The web app is not built yet. See `docs/PLAN.md`.

## Set up
Needs Node 22.12+ and Foundry 1.9.

```bash
npm ci
forge soldeer install
cp .env.example .env
```

Set `RPC_BSC_TESTNET` in `.env` to an archive endpoint for BSC testnet, then check it:

```bash
npm run heimdall -- rpc probe
```

## Use
```bash
npm run heimdall -- scan 0x45f1445c0e6359f1b3d9fcdb1175a03baf78ed7d
```

`scan` answers from the event history saved in `data/tape`, so it needs no RPC, and everyone gets the same report hash for the same address.

```bash
npm run heimdall -- verify 0x45f1445c0e6359f1b3d9fcdb1175a03baf78ed7d
```

`verify` compares the rebuilt answer with the chain itself, and the event history with a second provider. It needs both RPCs from `.env.example`. One difference is a FAIL. If no provider other than the tape's builder can answer, the verdict is INCOMPLETE, never PASS. Add `--tamper drop` (or `alter`, `duplicate`, `reorder`) to change one event in memory and watch it fail, and `--event` to pick the kind of event.

```bash
npm run heimdall -- stats
```

`stats` counts how common each kind of exposure is, over every wallet in the tape. It is testnet data, and our own wallets are left out.

### Fix what can be fixed
```bash
npm run heimdall -- fix plan 0x9F0620fEd21e57060FA2C3a7a41E5D8bBb6153B0
```

`fix plan` sorts every finding into three groups: you can end this, only someone else can, or it cannot be undone. For the first group it prints the unsigned call, which any wallet or multisig can send. For the others it says what still helps.

```bash
npm run heimdall -- fix apply 0x... <finding> --as <test wallet>
```

`fix apply` sends one fix (chain 97 only, from a test wallet in `.env`). It then asks a provider that did not build the history whether the permission is over, scans again, and lists what the account can still move or read. **Ending access protects new payments. It does not make anyone forget an amount.**

### Show an auditor a total, and none of the payments
```bash
npm run heimdall -- disclosure create --auditor 0x... --from 149961107 --to 149961155
```

```bash
npm run heimdall -- disclosure check 1
```

`create` finds every payment of the period and gives the auditor the encrypted sum (chain 97 only, from a test wallet in `.env`). The holder confirms 2 transactions for up to 100 payments. It refuses payments that the auditor may already know, for example from an earlier delegation. `disclosure cancel` ends one that was not finished. `check` needs no key. It compares the disclosure with the chain's history and says COMPLETE only if two providers name the same payments. Otherwise it says NOT CONFIRMED, and up to which block the payments are confirmed. If the token is not in Zama's list, the verdict itself says so and shows the address. Exit codes: 0 only for COMPLETE in a listed token, 3 if no second provider could answer, otherwise 2.

`tape confirm` compares the whole saved history with a provider that did not build it, and writes the result to `data/confirmed.json`.

```bash
npm run heimdall -- tape confirm
```

What a disclosure cannot do is listed in `docs/SPEC.md`.

### Seeded demo treasuries
```bash
npm run heimdall -- seed check showcase
```

`data/seed.json` holds treasuries that we exposed on purpose, always labelled "seeded demo". `seed check` compares what we planted with what `scan` finds. `seed make recording` creates a new one.

## Test
```bash
npm run lint
npm test
forge test
```

## Reused work
Parts of `cli/lib` (log fetcher, range ledger, canonical hashing, logging, RPC client) are adapted from [Janus](https://github.com/Monarchy712/Janus), an earlier MIT-licensed project by the same author. Each file says so on its first line. `src/vendor/openzeppelin-bc5919b` holds unchanged copies of [OpenZeppelin confidential contracts](https://github.com/OpenZeppelin/openzeppelin-confidential-contracts) (MIT), used by one demo token. The Foundry configuration comes from Zama's [fhevm-foundry-template](https://github.com/zama-ai/fhevm-foundry-template).

## License
Our own code is MIT, see `LICENSE`. The web page also contains Zama's SDK (`@zama-fhe/sdk`, `@fhevm/sdk`), which is BSD-3-Clause-Clear: that licence grants no patent rights. The page ships the licence text of every package in it as `licenses.md`.
