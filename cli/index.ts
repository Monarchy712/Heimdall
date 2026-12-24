#!/usr/bin/env node
import { Command } from "commander";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { confirmTape } from "./commands/confirm.js";
import { checkFacts } from "./commands/facts.js";
import type { CreateOptions } from "./commands/disclosure.js";
import { probeRpc } from "./commands/rpc-probe.js";
import { scan } from "./commands/scan.js";
import { TAMPER_EVENTS, TAMPER_KINDS, tamper } from "./commands/tamper.js";
import { DAY_OF_BLOCKS, warningsOf } from "./core/limits.js";
import { checkSite, extendWith, getFrom, NoAnswer, published, sizeOf, startFrom, updateDisclosures, writeSite } from "./commands/site.js";
import { stats } from "./commands/stats.js";
import { updateTape } from "./commands/tape.js";
import { verify } from "./commands/verify.js";
import { initWallets } from "./commands/wallets.js";
import { readTape } from "./core/tape.js";
import { annotation, onGithub } from "./lib/annotate.js";
import { checkBuild } from "./lib/build-check.js";
import { CHAIN } from "./lib/chains.js";
import { loadDotEnv, redact, rpcUrlFromEnv, UsageError } from "./lib/env.js";
import { writeJson } from "./lib/files.js";
import { HistoryError } from "./lib/history.js";
import { errorMessage, log } from "./lib/log.js";
import { isMissingHistory } from "./lib/logs.js";
import { makeRpc } from "./lib/rpc.js";
import { jobSources, sources } from "./lib/sources.js";
import { readLabels } from "./lib/labels.js";
import { conclude, NO, OK } from "./lib/summary.js";
import { VERSION } from "./version.js";

export const ExitCode = { OK: 0, USAGE: 1, FAILED: 2, RPC_CAPABILITY: 3 } as const;

async function run(fn: () => Promise<number>): Promise<void> {
  try {
    process.exitCode = await fn();
  } catch (e) {
    const message = errorMessage(e);
    log("error", { message });
    if (onGithub()) process.stderr.write(annotation("error", "Heimdall stopped", message));
    conclude(`${NO} ${message}`);
    // An RPC that refuses old blocks says nothing about the holder, so it must not look like a failed verification. Nor
    // must providers that do not answer look like providers that contradict each other.
    const silent = e instanceof HistoryError || e instanceof NoAnswer || isMissingHistory(message) || /HTTP request failed|request took too long|fetch failed/i.test(message);
    process.exitCode = e instanceof UsageError ? ExitCode.USAGE : silent ? ExitCode.RPC_CAPABILITY : ExitCode.FAILED;
  }
}

const blockOf = (to?: string): number | undefined => {
  if (to !== undefined && !/^\d{1,12}$/.test(to)) throw new UsageError("--to must be a block number");
  return to === undefined ? undefined : Number(to);
};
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
        // Only this one needs it: see .env.example.
        const r = await probeRpc(makeRpc(rpcUrlFromEnv(o.env)), o.env === "RPC_BSC_TESTNET_2");
        print(r);
        const bad = r.history.checks.filter((c) => !c.ok).map((c) => c.name);
        conclude(
          r.ok
            ? `${OK} RPC is suitable: a full scan needs about ${r.fullScanCalls} log calls.`
            : `${NO} RPC cannot support a scan${bad.length ? `: failed "${bad.join('", "')}"` : r.openLogs === false ? ": it refuses log questions that name no contract, and this one needs them" : ""}. Set ${o.env} to an archive endpoint.`,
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
        const r = await updateTape(sources(), blockOf(o.to));
        const more = jobSources(".cache")[0]!;
        const totals = await updateDisclosures([...sources(), more.builder, more.tokens], r.tape.manifest.pinned.block);
        print({ added: r.added, disclosureEvents: totals.logs.length, ...r.tape.manifest });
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

  tape
    .command("confirm")
    .description("Compare every event of the saved tape with providers that did not build it, and save the result")
    .action(() =>
      run(async () => {
        loadDotEnv();
        const r = await confirmTape(readTape(), sources());
        print(r);
        conclude(r.record ? `${OK} Other providers returned the same ${r.record.events.toLocaleString("en-US")} events up to block ${r.record.to}.` : `${NO} ${r.different.length} events differ. First: ${r.different[0]}`);
        return r.record ? ExitCode.OK : ExitCode.FAILED;
      }),
    );

  const site = program.command("site").description("The data of the web app");
  site
    .command("data")
    .description("Extend the published history with new events, confirm them with two other providers, and write the page's data. Needs no key")
    .requiredOption("--out <dir>", "the site's folder; its data folder is replaced")
    .option("--published <url>", "the address of the published site, to continue from its history")
    .option("--no-update", "use the saved history as it is, without any provider")
    .option("--to <block>", "last block (default: the finalized head)")
    .action((o: { out: string; published?: string; update: boolean; to?: string }) =>
      run(async () => {
        const work = mkdtempSync(join(tmpdir(), "heimdall-site-"));
        try {
          const dir = join(o.out, "data");
          // The history is read again from the written files for the check. So this copy must be out of reach by then.
          const cut = async () => {
            const from = join(work, "published");
            const old = o.published ? await published(getFrom(o.published), from) : null;
            const start = startFrom(readTape(), old);
            const asked = process.uptime();
            const now = o.update ? await extendWith(start, jobSources(join(work, "cache")), blockOf(o.to)) : start;
            const waited = process.uptime() - asked;
            const written = writeSite(now, dir, { commit: process.env.GITHUB_SHA ?? null, tapeFrom: from });
            const { pinned, events } = now.tape.manifest;
            const lastDay = now.tape.logs.filter((l) => l[0] > pinned.block - DAY_OF_BLOCKS).length;
            return { lastDay, waited, before: { manifest: start.tape.manifest }, asOf: pinned, events, added: events - start.tape.manifest.events, continuedFrom: old ? "the published site" : "the repository", ...written };
          };
          const { before, lastDay, waited, ...r } = await cut();
          const checked = checkSite(dir, before);
          const size = sizeOf(o.out);
          const load = { events: r.events, lastDay, siteMB: size.bytes / 1e6, seconds: process.uptime(), waited, memoryMB: process.resourceUsage().maxRSS / 1e3 };
          const warnings = warningsOf(load);
          print({ ...r, ...checked, ...size, seconds: Math.round(load.seconds), waited: Math.round(waited), memoryMB: Math.round(load.memoryMB), warnings });
          // GitHub shows such a line on the page of the run.
          for (const w of warnings) process.stderr.write(onGithub() ? annotation("warning", "The site is nearly full", w) : `${NO} ${w}\n`);
          conclude(`${OK} ${r.added} new events, up to block ${r.asOf.block}. ${r.holders} addresses have a file.`);
          return ExitCode.OK;
        } finally {
          rmSync(work, { recursive: true, force: true });
        }
      }),
    );
  site
    .command("check")
    .description("Search a built site for keys and private RPC URLs")
    .argument("<dir>")
    .action((dir: string) =>
      run(async () => {
        loadDotEnv();
        if (!existsSync(dir)) throw new UsageError(`there is no folder ${dir}`);
        const r = checkBuild(dir, process.env, Object.keys(readLabels()));
        print(r);
        const wrong = r.leaks.length ? `${r.leaks.length} possible leaks. Do not publish.` : r.licences ? null : "The licence texts of the packages in the page are missing (licenses.md). Do not publish.";
        if (wrong && onGithub()) process.stderr.write(annotation("error", "Heimdall stopped", wrong));
        conclude(wrong ? `${NO} ${wrong}` : `${OK} No key and no private RPC URL in ${r.files} files.`);
        return wrong ? ExitCode.FAILED : ExitCode.OK;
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

  const disclosure = program.command("disclosure").description("Show an auditor the total of some payments, and none of the payments");
  // Loaded on demand: scan and verify must not need the signing and decryption libraries.
  const load = () => import("./commands/disclosure.js");
  disclosure
    .command("deploy")
    .description("Deploy ScopedDisclosure on chain 97 from a test wallet and save its address")
    .option("--as <wallet>", "test wallet that pays", "TREASURY")
    .action((o: { as: string }) =>
      run(async () => {
        loadDotEnv();
        const [{ deploy }, { saveDeployment }] = await Promise.all([import("./lib/live.js"), import("./lib/deployments.js")]);
        const d = await deploy(o.as, "ScopedDisclosure");
        saveDeployment("ScopedDisclosure", d);
        print(d);
        conclude(`${OK} ScopedDisclosure is at ${d.address}.`);
        return ExitCode.OK;
      }),
    );
  disclosure
    .command("create")
    .description("Find every payment in a period on chain and show the auditor their total (chain 97, test wallets only)")
    .requiredOption("--auditor <address>")
    .requiredOption("--from <block>", "first block of the period")
    .requiredOption("--to <block>", "last block of the period")
    .option("--token <address>", "confidential token", CHAIN.cUSDCMock)
    .option("--direction <in|out>", "payments to the holder, or from it", "in")
    .option("--label <text>", "PUBLIC text of at most 32 bytes; never put anything secret in it", "")
    .option("--as <wallet>", "test wallet that is the holder", "TREASURY")
    .option("--batch <n>", "amounts per transaction; up to this many need 2 transactions in all", "100")
    .option("--steps", "open, add and close in separate transactions, also when one would do")
    .option("--resume <id>", "continue an unfinished disclosure")
    .option("--skip-amount-check", "do not read the amounts first; if all but one of them are 0, the total shows that one")
    .option("--allow-known-payments", "go on although the auditor can or could read some of the payments; it can subtract those from the total")
    .action((o: Omit<CreateOptions, "from" | "to" | "batch"> & { from: string; to: string; batch: string }) =>
      run(async () => {
        loadDotEnv();
        const batch = Number(o.batch);
        if (!Number.isInteger(batch) || batch < 1 || batch > 120) throw new UsageError("--batch must be from 1 to 120");
        if (o.direction !== "in" && o.direction !== "out") throw new UsageError("--direction must be in or out");
        const r = await (await load()).create({ ...o, from: Number(o.from), to: Number(o.to), batch }, sources());
        print(r);
        conclude(`${OK} Disclosure ${r.id}, in ${r.transactions} transactions: the auditor can read the total of ${r.amounts} payments${o.allowKnownPayments ? "" : ", and none of them"}. Next: npm run heimdall -- disclosure check ${r.id}`);
        return ExitCode.OK;
      }),
    );
  disclosure
    .command("check")
    .description("Compare a disclosure with the chain's history: is every payment of the period in the total, and nothing else?")
    .argument("<id>")
    .option("--contract <address>", "an earlier version of the contract (data/deployments.json); default: the current one")
    .option("--out <file>", "write the JSON here as well")
    .action((id: string, o: { out?: string; contract?: string }) =>
      run(async () => {
        loadDotEnv();
        const r = await (await load()).check(id, sources(), undefined, o.contract);
        print(r);
        if (o.out) writeJson(o.out, r);
        // A token that only has the right name is no success for a script either. Nobody to ask is not a failed check.
        const good = r.result === "COMPLETE" && !r.token;
        conclude(`${good ? OK : NO} ${r.conclusion}`);
        const silent = r.result === "COMPLETE" ? r.token?.listed === null : r.result === "NOT CONFIRMED" && !r.disagree;
        return good ? ExitCode.OK : silent ? ExitCode.RPC_CAPABILITY : ExitCode.FAILED;
      }),
    );

  disclosure
    .command("cancel")
    .description("Give up an unfinished disclosure (chain 97, test wallets only). Its payments can then be used again")
    .argument("<id>")
    .option("--as <wallet>", "test wallet that is the holder", "TREASURY")
    .action((id: string, o: { as: string }) =>
      run(async () => {
        loadDotEnv();
        const r = await (await load()).cancel(id, o.as);
        print(r);
        conclude(`${OK} Disclosure ${id} is cancelled. The auditor never gets a total from it.`);
        return ExitCode.OK;
      }),
    );

  const fix = program.command("fix").description("What the holder can end, what only others can end, and what cannot be undone");
  fix
    .command("plan")
    .description("Every finding with what can be done about it, and the unsigned call to do it. From the saved history, no RPC needed")
    .argument("<address>")
    .option("--live", "add the events since the saved history (needs the RPCs in .env)")
    .option("--out <file>", "write the JSON here as well")
    .action((address: string, o: { live?: boolean; out?: string }) =>
      run(async () => {
        loadDotEnv();
        const r = await (await import("./commands/fix.js")).plan(address, o.live ? sources() : null);
        print(r);
        if (o.out) writeJson(o.out, r);
        for (const f of r.findings) conclude(`${f.id}  ${f.group.padEnd(22)} ${f.account}: ${f.what}`);
        conclude(`${r.findings.length ? NO : OK} ${r.conclusion}`);
        return ExitCode.OK;
      }),
    );
  fix
    .command("apply")
    .description("Send one fix from a test wallet (chain 97 only), then ask a provider that did not build the history if it worked")
    .argument("<address>")
    .argument("<finding>", "the ID that fix plan shows")
    .requiredOption("--as <wallet>", "test wallet of the holder")
    .option("--out <file>", "write the JSON here as well")
    .action((address: string, id: string, o: { as: string; out?: string }) =>
      run(async () => {
        loadDotEnv();
        const r = await (await import("./commands/fix.js")).apply(address, id, o.as, sources());
        print(r);
        if (o.out) writeJson(o.out, r);
        conclude(`${r.result === "ENDED" ? OK : NO} ${r.conclusion}`);
        return r.result === "ENDED" ? ExitCode.OK : ExitCode.RPC_CAPABILITY;
      }),
    );

  const demo = program.command("seed").description("Demo treasuries on chain 97 with exposures planted on purpose, always labelled as seeded");
  demo
    .command("make")
    .description("showcase: stays exposed for anyone to scan. recording: a new treasury for the live revoke, at any time")
    .argument("<showcase|recording>")
    .action((kind: string) =>
      run(async () => {
        loadDotEnv();
        const { name, treasury } = await (await import("./commands/seed.js")).seed(kind);
        print({ name, ...treasury });
        conclude(`${OK} ${name} is at ${treasury.address}, with ${treasury.planted.length} planted exposures. Next: tape update, then seed check ${name}`);
        return ExitCode.OK;
      }),
    );
  demo
    .command("check")
    .description("Does scan find every planted exposure of this treasury, and nothing else? From the saved tape, no RPC needed")
    .argument("<name>")
    .option("--out <file>", "write the JSON here as well")
    .action((name: string, o: { out?: string }) =>
      run(async () => {
        const r = (await import("./commands/seed.js")).checkSeed(name);
        print(r);
        if (o.out) writeJson(o.out, r);
        conclude(`${r.ok ? OK : NO} ${r.treasury}, seeded demo: scan found ${r.found.length} of ${r.planted} planted exposures and ${r.unexplained.length} that nobody planted.`);
        return r.ok ? ExitCode.OK : ExitCode.FAILED;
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
  // Zama's SDK keeps worker threads open, which would keep a finished command running for ever.
  process.stdout.write("", () => process.exit());
}
