#!/usr/bin/env node
import { Command } from "commander";
import { pathToFileURL } from "node:url";
import { checkFacts } from "./commands/facts.js";
import { probeRpc } from "./commands/rpc-probe.js";
import { scan } from "./commands/scan.js";
import { TAMPER_EVENTS, TAMPER_KINDS, tamper } from "./commands/tamper.js";
import { stats } from "./commands/stats.js";
import { updateTape } from "./commands/tape.js";
import { verify } from "./commands/verify.js";
import { initWallets } from "./commands/wallets.js";
import { readTape } from "./core/tape.js";
import { CHAIN } from "./lib/chains.js";
import { loadDotEnv, redact, rpcUrlFromEnv, UsageError } from "./lib/env.js";
import { writeJson } from "./lib/files.js";
import { HistoryError } from "./lib/history.js";
import { errorMessage, log } from "./lib/log.js";
import { isMissingHistory } from "./lib/logs.js";
import { makeRpc } from "./lib/rpc.js";
import { sources } from "./lib/sources.js";
import { conclude, NO, OK } from "./lib/summary.js";
import { VERSION } from "./version.js";

export const ExitCode = { OK: 0, USAGE: 1, FAILED: 2, RPC_CAPABILITY: 3 } as const;

async function run(fn: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await fn();
  } catch (e) {
    const message = errorMessage(e);
    log("error", { message });
    // An RPC that refuses old blocks says nothing about the holder, so it must not look like a failed verification.
    process.exitCode = e instanceof UsageError ? ExitCode.USAGE : e instanceof HistoryError || isMissingHistory(message) ? ExitCode.RPC_CAPABILITY : ExitCode.FAILED;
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

  const tape = program.command("tape").description("The saved event history that every report is built from");
  tape
    .command("update")
    .description("Download the events since the tape's last block (or since the ACL's deployment) and extend the tape")
    .option("--to <block>", "last block (default: the finalized head)")
    .action((o: { to?: string }) =>
      run(async () => {
        loadDotEnv();
        const r = await updateTape(sources(), o.to ? Number(o.to) : undefined);
        print({ added: r.added, ...r.tape.manifest });
        conclude(`${OK} ${r.added} new events. The tape now holds ${r.tape.manifest.events}, up to block ${r.tape.manifest.pinned.block}.`);
        return ExitCode.OK;
      }),
    );
  tape
    .command("check")
    .description("Check the saved tape against its own hashes (no RPC)")
    .action(() =>
      run(async () => {
        const t = readTape();
        print(t.manifest);
        conclude(`${OK} The tape is intact: ${t.manifest.events} events up to block ${t.manifest.pinned.block}.`);
        return ExitCode.OK;
      }),
    );

  program
    .command("scan")
    .description("Who can move this holder's tokens, and who can read its amounts? From the saved tape, no RPC needed")
    .argument("<address>")
    .option("--out <file>", "write the JSON here as well")
    .action((address: string, o: { out?: string }) =>
      run(async () => {
        const r = scan(address);
        print(r);
        if (o.out) writeJson(o.out, r);
        conclude(`${r.summary.needReview ? NO : OK} ${r.summary.conclusion}`);
        return ExitCode.OK;
      }),
    );

  program
    .command("stats")
    .description("How common each kind of exposure is, over every wallet in the saved tape (testnet data, no RPC needed)")
    .option("--out <file>", "write the JSON here as well")
    .action((o: { out?: string }) =>
      run(async () => {
        const r = stats();
        print(r);
        if (o.out) writeJson(o.out, r);
        conclude(`${OK} ${r.conclusion}`);
        return ExitCode.OK;
      }),
    );

  program
    .command("verify")
    .description("Compare the rebuilt state with the chain's own answers, and the event list with a second RPC")
    .argument("<address>")
    .option("--checkpoints <n>", "blocks to compare at", "12")
    .option("--every-account", "compare every value of the holder with every account the ACL has ever named")
    .option("--tamper <kind>", `change one event in memory first, to see verify fail: ${TAMPER_KINDS.join(", ")}`)
    .option("--event <kind>", `which event --tamper changes: ${TAMPER_EVENTS.join(", ")}`, "allow")
    .option("--out <file>", "write the JSON here as well")
    .action((address: string, o: { checkpoints: string; everyAccount?: boolean; tamper?: string; event: string; out?: string }) =>
      run(async () => {
        const n = Number(o.checkpoints);
        if (!Number.isInteger(n) || n < 2) throw new UsageError("--checkpoints must be a whole number of at least 2");
        loadDotEnv();
        const t = o.tamper ? tamper(readTape(), address, o.tamper, o.event) : null;
        if (t) conclude(`Test run. Changed on purpose (${o.tamper}): ${t.event}${t.other ? ` and ${t.other}` : ""}`);
        const checked = await verify(address, sources(), { checkpoints: n, everyAccount: o.everyAccount }, t?.tape);
        const r = t ? { tampered: { kind: o.tamper, eventKind: o.event, event: t.event, other: t.other }, ...checked } : checked;
        print(r);
        if (o.out) writeJson(o.out, r);
        conclude(`${r.verdict === "PASS" ? OK : NO} ${r.conclusion}`);
        return r.verdict === "PASS" ? ExitCode.OK : r.verdict === "FAIL" ? ExitCode.FAILED : ExitCode.RPC_CAPABILITY;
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
