/**
 * Compare the token events of the most recent windows with a third, keyless provider: every contract, no address filter.
 * That provider allows 300 calls a day, so this covers recent history only. Usage: public-compare.ts <windows>
 */
import { readTape } from "../core/tape.js";
import { CHAIN } from "../lib/chains.js";
import { writeJson } from "../lib/files.js";
import { STREAMS, slim, windowsOf } from "../lib/windows.js";
import type { RawLog } from "../lib/rpc.js";

const URL_ = "https://bnb-testnet.api.onfinality.io/public";
const n = Number(process.argv[2] ?? 100);
const tape = readTape(process.argv[3]);
const windows = windowsOf(CHAIN.aclDeployBlock, BigInt(tape.manifest.pinned.block), 10_000n).slice(-n);
const from = Number(windows[0]![0]);
const mine = tape.logs.filter((l) => l[0] >= from && l[4] !== CHAIN.acl.toLowerCase()).map((l) => JSON.stringify(l));
const theirs: string[] = [];
let calls = 0;
for (const [f, t] of windows) {
  for (let tries = 0; ; tries++) {
    calls++;
    const r = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{ topics: STREAMS.token.topics, fromBlock: `0x${f.toString(16)}`, toBlock: `0x${t.toString(16)}` }] }) });
    const j = (await r.json().catch(() => ({}))) as { result?: RawLog[] };
    await new Promise((x) => setTimeout(x, 1_100));
    if (j.result) {
      theirs.push(...j.result.map((l) => JSON.stringify(slim(l))));
      break;
    }
    if (tries >= 5) throw new Error(`HTTP ${r.status} at ${f}-${t} after ${calls} calls`);
  }
}
const a = new Set(mine);
const b = new Set(theirs);
const out = { provider: "OnFinality public endpoint", fromBlock: from, toBlock: tape.manifest.pinned.block, windows: n, calls, tape: mine.length, atProvider: theirs.length, onlyInTape: mine.filter((x) => !b.has(x)).length, onlyAtProvider: theirs.filter((x) => !a.has(x)).length };
writeJson("reports/p2-public-compare.json", out);
console.log(JSON.stringify(out));
