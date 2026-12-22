#!/usr/bin/env node
import { Command } from "commander";
import { pathToFileURL } from "node:url";
import { scanAcl } from "./commands/acl-scan.js";
import { checkFacts } from "./commands/facts.js";
import { probeRpc } from "./commands/rpc-probe.js";
import { initWallets } from "./commands/wallets.js";
import { CHAIN } from "./lib/chains.js";
import { loadDotEnv, redact, rpcUrlFromEnv, UsageError } from "./lib/env.js";
import { writeJson } from "./lib/files.js";
import { HistoryError } from "./lib/history.js";
import { errorMessage, log } from "./lib/log.js";
import { makeRpc } from "./lib/rpc.js";
import { conclude, NO, OK } from "./lib/summary.js";
import { VERSION } from "./version.js";

export const ExitCode = { OK: 0, USAGE: 1, FAILED: 2, RPC_CAPABILITY: 3 } as const;

async function run(fn: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await fn();
  } catch (e) {
    log("error", { message: errorMessage(e) });
    process.exitCode = e instanceof UsageError ? ExitCode.USAGE : e instanceof HistoryError ? ExitCode.RPC_CAPABILITY : ExitCode.FAILED;
  }
}

const print = (v: unknown) =>
  process.stdout.write(redact(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2)) + "\n");

export function buildProgram(): Command {
  const program = new Command();
  program.name("heimdall").description("See who can see: who can move your confidential tokens, and who can read your encrypted amounts.").version(VERSION);

  const rpc = program.command("rpc").description("RPC utilities");
  rpc
    .command("probe")
    .description("Check that the RPC can support a scan: chain ID, log range, and history back to the ACL's first block")
    .option("--env <name>", "environment variable that holds the RPC URL", CHAIN.rpcEnv)
    .action((o: { env: string }) =>
      run(async () => {
        loadDotEnv();
        const r = await probeRpc(makeRpc(rpcUrlFromEnv(o.env)));
        print(r);
        const bad = r.history.checks.filter((c) => !c.ok).map((c) => c.name);
        conclude(
          r.ok
            ? `${OK} RPC is suitable: a full scan needs about ${r.fullScanCalls} log calls.`
            : `${NO} RPC cannot support a scan${bad.length ? `: failed "${bad.join('", "')}"` : ""}. Set ${o.env} to an archive endpoint.`,
        );
        return r.ok ? ExitCode.OK : ExitCode.RPC_CAPABILITY;
      }),
    );

  program
    .command("facts")
    .description("Read the deployed Zama contracts at the latest block and decode recent real logs")
    .option("--out <file>", "write the JSON here as well")
    .action((o: { out?: string }) =>
      run(async () => {
        loadDotEnv();
        const url = rpcUrlFromEnv(CHAIN.rpcEnv);
        const r = await checkFacts(url, makeRpc(url));
        print(r);
        if (o.out) writeJson(o.out, r);
        conclude(`${OK} Decoded ${r.recentLogs.aclDecoded} real ACL logs with no unknown events.`);
        return ExitCode.OK;
      }),
    );

  program
    .command("scan-acl")
    .description("Download every ACL event since deployment into .cache (resumable)")
    .option("--to <block>", "last block (default: finalized head)")
    .action((o: { to?: string }) =>
      run(async () => {
        loadDotEnv();
        const r = makeRpc(rpcUrlFromEnv(CHAIN.rpcEnv));
        const s = await scanAcl(r, o.to ? BigInt(o.to) : await r.blockNumber("finalized"));
        print(s);
        conclude(`${OK} ACL history covered from block ${s.fromBlock} to ${s.toBlock} with no gaps, in ${s.calls} calls.`);
        return ExitCode.OK;
      }),
    );

  const wallets = program.command("wallets").description("Throwaway chain-97 test wallets");
  wallets
    .command("init")
    .description("Create missing test wallets in .env (gitignored) and print their addresses, never their keys")
    .action(() =>
      run(async () => {
        const w = initWallets();
        print(w);
        conclude(`${OK} Fund only the TREASURY address with test BNB: ${w[0]?.address}`);
        return ExitCode.OK;
      }),
    );
  return program;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildProgram().parseAsync(process.argv);
}
