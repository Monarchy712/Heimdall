# Heimdall

**See who can see.** Heimdall shows a holder of ERC-7984 confidential tokens who can move those tokens and who can read the encrypted amounts. It rebuilds the answer from chain history, checks it against the chain's own view functions, and helps the holder fix problems.

Status: in development for the BNB Privacy Hackathon (Zama track). The command line scanner works; the web app and the fixes are not built yet. See `docs/PLAN.md`.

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

`verify` compares the rebuilt answer with the chain itself, and the event history with a second provider. It needs both RPCs from `.env.example`. One difference is a FAIL. If the second provider cannot answer, the verdict is INCOMPLETE, never PASS. Add `--tamper drop` (or `alter`, `duplicate`, `reorder`) to change one event in memory and watch it fail.

## Test
```bash
npm run lint
npm test
forge test
```

## Reused work
Parts of `cli/lib` (log fetcher, range ledger, canonical hashing, logging, RPC client) are adapted from [Janus](https://github.com/Monarchy712/Janus), an earlier MIT-licensed project by the same author. Each file says so on its first line. The Foundry configuration and `FHECounter` example come from Zama's [fhevm-foundry-template](https://github.com/zama-ai/fhevm-foundry-template).
