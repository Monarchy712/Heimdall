// Download both event streams from one RPC: npx tsx cli/spikes/download.ts <1|2> <acl|token> <to>
import { CHAIN } from "../lib/chains.js";
import { loadDotEnv, redact, rpcUrlFromEnv } from "../lib/env.js";
import { makeRpc } from "../lib/rpc.js";
import { downloadWindows, type StreamName } from "../lib/windows.js";
loadDotEnv();
const [n, stream, to] = process.argv.slice(2) as [string, StreamName, string];
const s = await downloadWindows(makeRpc(rpcUrlFromEnv(n === "1" ? "RPC_BSC_TESTNET" : "RPC_BSC_TESTNET_2")), stream, CHAIN.aclDeployBlock, BigInt(to), { dir: `.cache/rpc${n}`, window: n === "1" ? 10_000n : 50_000n, concurrency: 6 });
console.log(redact(JSON.stringify(s, (_k, v) => (typeof v === "bigint" ? String(v) : v))));
process.exit();
