# Heimdall

**See who can see.** Heimdall shows a holder of ERC-7984 confidential tokens who can move those tokens and who can read the encrypted amounts. It rebuilds the answer from chain history, checks it against the chain's own view functions, and helps the holder fix problems.

Status: in development for the BNB Privacy Hackathon (Zama track). The scanner is not built yet. See `docs/PLAN.md`.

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

## Test
```bash
npm run lint
npm test
forge test
```

## Reused work
Parts of `cli/lib` (log fetcher, range ledger, canonical hashing, logging, RPC client) are adapted from [Janus](https://github.com/Monarchy712/Janus), an earlier MIT-licensed project by the same author. Each file says so on its first line. The Foundry configuration and `FHECounter` example come from Zama's [fhevm-foundry-template](https://github.com/zama-ai/fhevm-foundry-template).
