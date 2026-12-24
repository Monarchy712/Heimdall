# Heimdall

**See who can see.** Confidential tokens (ERC-7984) hide amounts. They do not show who can still read them, or who can move them. Heimdall lists both for any holder on BNB Chain testnet, checks the list against the chain, and lets the holder end what can be ended.

**Try it: [monarchy712.github.io/Heimdall](https://monarchy712.github.io/Heimdall/)**. No wallet is needed to look. Click "Open the demo".

![The demo treasury in Heimdall: four permissions that the holder can end now, two accounts that can move its tokens, and the accounts that can read its new payments](docs/overview.png)

Built for the BNB Privacy Hackathon, Zama track. Testnet only. Nothing here has had an outside audit: see the [threat model](docs/THREAT_MODEL.md).

## Three results

1. **The problem is real.** Of 1,573 testnet wallets with confidential tokens, 240 (15.3%) have a transfer or balance that an account needing review can read, **excluding likely payers**. In 416 (26.4%), a contract can move tokens as an operator, and in 119 (7.6%) with no end date. These are testnet numbers ([statistics](reports/stats.json)).
2. **The list matches the chain.** For 8 holders (5 real ones and 3 of our demo treasuries), `verify` asked the chain about 960,975 pairs of encrypted value and account, 835,486 of them for one holder. In 951,362 of them, the account never had access. **0 mismatches.** A second provider returned the same 207,525 access events ([reports](reports)).
3. **It can be fixed, and Zama's network agrees.** In a live test on a treasury that we had seeded, with a stand-in wallet, a bookkeeper read a payment. The holder ended the access with one transaction, and an independent provider confirmed it 5 seconds later. Another payment was then refused by the SDK and by Zama's own relayer. An auditor then read the total of 9 payments, exactly right, and was refused on a single payment ([live run with transactions](reports/p6-live.json)).

## Quick start, 2 minutes

You need [Node](https://nodejs.org) 22.12 or newer. No key, no RPC, no wallet.

```bash
git clone https://github.com/Monarchy712/Heimdall.git && cd Heimdall
```

```bash
npm ci --ignore-scripts
```

Scan the demo treasury. We planted its problems ourselves:

```bash
npm run heimdall -- scan 0xb00C0F7a9CeeF24c0BaCE8F1c13b472daB59aCe9
```

`scan` works from the event history in `data/tape`. Everybody gets the same report hash for the same address and history. Then see what can be done about each finding:

```bash
npm run heimdall -- fix plan 0xb00C0F7a9CeeF24c0BaCE8F1c13b472daB59aCe9
```

To see the web page on your own computer, with the history saved in this repository:

```bash
npm run preview:web
```

It prints the address to open. If this history is more than a day old, the page says so and shows the state of that time. A job on GitHub brings the [live site](https://monarchy712.github.io/Heimdall/) up to date. It is planned twice an hour, but GitHub starts fewer runs than planned.

## How it works

1. **Read everything.** Heimdall reads every event of Zama's access list since its first block, and every transfer, operator and observer event of the confidential tokens. Filtering by known callers misses real access.
2. **Rebuild.** Pure code turns the ordered events into a state: who may read which value, and who may move which token. The page and the command line run the same code.
3. **Explain.** Each account is expected or needs review, with the reason and the transaction that proves it.
4. **Check.** `verify` asks the chain's own view functions, also about accounts that never had access, and compares the event list with a second provider. One difference is a FAIL.
5. **Fix.** The holder ends a permission. It counts as ended only after a provider that did not supply the history says so.
6. **Disclose.** [`ScopedDisclosure`](src/ScopedDisclosure.sol) gives an auditor the encrypted total of some payments, and none of the payments.

What Heimdall does **not** do: hide addresses or times, undo a permanent grant, or make anybody forget an amount. [The specification](docs/SPEC.md) and the [threat model](docs/THREAT_MODEL.md) list the limits that we know.

## Commands

### Without any key

| Command | What it does |
|---|---|
| `npm run heimdall -- scan <address>` | who can move the tokens, and who can read the amounts |
| `npm run heimdall -- fix plan <address>` | what you can end, what only others can end, and what cannot be undone. Prints the unsigned calls |
| `npm run heimdall -- stats` | how common each kind of exposure is, over every wallet in the history. Our own wallets are left out |
| `npm run heimdall -- seed check showcase` | compares what we planted in the demo treasury with what `scan` finds |
| `npm run heimdall -- tape check` | checks the saved history against its own hashes |

Each command prints JSON. npm adds two lines of its own before it: write `npm run -s heimdall -- scan <address>` to give the JSON to another program.

### With two RPC endpoints

```bash
cp .env.example .env
```

Put two BSC testnet endpoints from different companies into `.env`. Both must serve events since block 139,783,775. The second one must also answer log questions that name no contract: `tape update`, `fix plan --live`, `fix apply` and `disclosure` use it for that. `verify`, `fix apply` and `disclosure` also ask public nodes (Sentio, thirdweb, PublicNode), so these see the address too. Check your two:

```bash
npm run heimdall -- rpc probe
```

```bash
npm run heimdall -- rpc probe --env RPC_BSC_TESTNET_2
```

```bash
npm run heimdall -- verify 0xb00C0F7a9CeeF24c0BaCE8F1c13b472daB59aCe9
```

`verify` says PASS, FAIL, or INCOMPLETE if no provider that did not build the history could answer. Add `--tamper drop` (or `alter`, `duplicate`, `reorder`) to change one event in memory and watch it fail. `--event` picks the kind of event.

```bash
npm run heimdall -- disclosure check 10
```

`disclosure check` compares a disclosed total with the chain. It says COMPLETE only if two providers name the same payments. Otherwise it says up to which block the payments are confirmed. If the token is not in Zama's list, the verdict says so and shows the address. Exit codes: 0 only for COMPLETE with a listed token, 3 if no second provider could answer or Zama's token list could not be read, otherwise 2.

`npm run heimdall -- tape update` brings the saved history up to date, and `npm run heimdall -- tape confirm` compares all of it with a provider that did not build it. That takes several minutes, depending on the provider.

### With test wallets

These commands send transactions, on chain 97 only, from throwaway wallets in `.env`. They refuse the demo treasury.

```bash
npm run heimdall -- wallets init
```

`wallets init` makes the wallets and prints their addresses. Give TREASURY some test BNB from the [faucet](https://www.bnbchain.org/en/testnet-faucet). Then make your own treasury with planted problems:

```bash
npm run heimdall -- seed make recording
```

It prints the new wallet's name, for example `RECORDING_8`. End one permission. The finding's ID comes from `fix plan <address> --live`:

```bash
npm run heimdall -- fix apply <address> <finding> --as RECORDING_8
```

`fix apply` waits until an independent provider confirms the end, reads the chain again, and lists what the account can still move or read. **Ending access protects new payments. It does not make anyone forget an amount.**

Show an auditor the total of the payments between two blocks:

```bash
npm run heimdall -- disclosure create --auditor <address> --from <block> --to <block> --as RECORDING_8
```

It needs 2 transactions for up to 100 payments. It refuses fewer than 2 payments above 0, a payment that is already in another total for this auditor, and payments that the auditor may know, for example as a former delegate. (`--skip-amount-check` and `--allow-known-payments` turn the first and the last of these off.) `disclosure cancel <id>` ends one that was not finished.

**One case it cannot see.** Money that came in and was paid on is a new encrypted value with the same number. If an auditor gets one total with the first payment and one with the second, it can compare them and may learn a single payment. The command and the page say so before they ask for a signature, if the auditor already has a total from you ([ADR-019](docs/DECISIONS.md)).

## Test

```bash
npm run lint
```

```bash
npm test
```

The contracts need [Foundry](https://getfoundry.sh) 1.9:

```bash
forge soldeer install
```

```bash
forge test
```

The page is tested in real browsers, Chrome and Firefox. Add `-- --project chrome` if you have only Chrome:

```bash
npm run test:web
```

## Where things are

| | |
|---|---|
| [`docs/SPEC.md`](docs/SPEC.md) | what it does, its limits, and the acceptance criteria with their evidence |
| [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) | what is protected, what is not, who has to be trusted, and what mainnet would need |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | why it is built this way |
| [`docs/reports`](docs/reports) | the report of each phase, with corrections |
| [`cli/core`](cli/core) | the rules, without any network code. The page runs the same files |
| [`src/ScopedDisclosure.sol`](src/ScopedDisclosure.sol) | the disclosure contract, on chain 97 at [`0x1aa5af7cf5b5f083d06fee35f062571f86f26b88`](https://testnet.bscscan.com/address/0x1aa5af7cf5b5f083d06fee35f062571f86f26b88), [source verified on Sourcify](https://repo.sourcify.dev/97/0x1AA5AF7Cf5B5f083d06FeE35f062571f86F26b88) |

## Reused work

Parts of `cli/lib` (log fetcher, range ledger, canonical hashing, logging, RPC client) are adapted from [Janus](https://github.com/Monarchy712/Janus), an earlier MIT-licensed project by the same author. Each file says so on its first line. `src/vendor/openzeppelin-bc5919b` holds unchanged copies of [OpenZeppelin confidential contracts](https://github.com/OpenZeppelin/openzeppelin-confidential-contracts) (MIT), used by one demo token. The Foundry configuration comes from Zama's [fhevm-foundry-template](https://github.com/zama-ai/fhevm-foundry-template).

## License

Our own code is MIT, see [`LICENSE`](LICENSE). The web page also contains Zama's SDK (`@zama-fhe/sdk`, `@fhevm/sdk`), which is BSD-3-Clause-Clear: that licence grants no patent rights. The page ships the licence texts of the packages in it as `licenses.md`.
