/** P4-D4: which public RPCs let a web page read the ACL's events, how much at a time, and how fast? */
import { CHAIN } from "../../cli/lib/chains.js";
import { encodeFunctionData } from "viem";
import { ACL_ABI, TOPIC } from "../../cli/lib/abi.js";
import type { RawLog } from "../../cli/lib/rpc.js";

const hex = (n: number) => `0x${n.toString(16)}`;
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** One JSON-RPC call by plain fetch, so that the browser's own cross-origin rules decide. */
async function call(url: string, method: string, params: unknown[], timeout = 20_000): Promise<{ result: any; bytes: number; ms: number }> {
  const t = performance.now();
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(timeout) });
  const text = await r.text();
  let j: { result?: unknown; error?: { message?: string; code?: number } };
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${r.status}: ${text.slice(0, 80)}`);
  }
  if (j.error || j.result === undefined || j.result === null) throw new Error(`HTTP ${r.status}: ${j.error?.message ?? text.slice(0, 80)}`.slice(0, 160));
  return { result: j.result, bytes: text.length, ms: Math.round(performance.now() - t) };
}
const logs = (url: string, from: number, to: number) => call(url, "eth_getLogs", [{ address: CHAIN.acl, fromBlock: hex(from), toBlock: hex(to) }], 40_000);

export async function probe(url: string) {
  const out: Record<string, unknown> = { url };
  try {
    const head = Number((await call(url, "eth_blockNumber", [])).result);
    out.head = head;
    out.view = await call(url, "eth_call", [{ to: CHAIN.acl, data: encodeFunctionData({ abi: ACL_ABI, functionName: "getUserDecryptionDelegationExpirationDate", args: [CHAIN.acl, CHAIN.cUSDCMock, CHAIN.cUSDCMock] }) }, "latest"]).then((r) => (/^0x0{64}$/.test(r.result) ? "answers" : `wrong answer ${r.result}`), (e: Error) => e.message);
    out.finalized = await call(url, "eth_getBlockByNumber", ["finalized", false]).then((r) => head - Number(r.result.number), (e: Error) => e.message);
    let most = 0;
    for (const n of [100, 1_000, 2_000, 5_000, 10_000, 50_000]) {
      const r = await logs(url, head - 20 - n + 1, head - 20).catch((e: Error) => e);
      if (r instanceof Error) {
        out.logsRefusedAt = { blocks: n, error: r.message };
        break;
      }
      most = n;
      out.logs = { blocks: n, events: r.result.length, bytes: r.bytes, ms: r.ms };
    }
    out.mostBlocks = most;
    out.anyContract = await call(url, "eth_getLogs", [{ topics: [[TOPIC.TRANSFER_V1, TOPIC.TRANSFER_V2]], fromBlock: hex(head - 119), toBlock: hex(head - 20) }]).then((r) => `answers (${r.result.length})`, (e: Error) => e.message);
  } catch (e) {
    out.failed = `${(e as Error).name}: ${(e as Error).message}`.slice(0, 160);
  }
  return out;
}

/** Every ACL event from `from` to `to`, unfiltered, from one provider. Retries a refused window, never skips one. */
export async function download(url: string, from: number, to: number, size: number, lanes: number, budget: number) {
  const t = performance.now();
  const windows: [number, number][] = [];
  for (let a = from; a <= to; a += size) windows.push([a, Math.min(a + size - 1, to)]);
  const got = new Map<number, RawLog[]>();
  let [bytes, retries, next, done] = [0, 0, 0, 0];
  const errors = new Set<string>();
  let stopped = false;
  const lane = async () => {
    while (next < windows.length && !stopped) {
      const [a, b] = windows[next++]!;
      for (let i = 0; ; i++) {
        if (performance.now() - t > budget) return void (stopped = true);
        try {
          const r = await logs(url, a, b);
          got.set(a, r.result);
          bytes += r.bytes;
          done++;
          break;
        } catch (e) {
          retries++;
          errors.add((e as Error).message.replace(/\d{6,}/g, "N").slice(0, 100));
          await wait(Math.min(400 * 2 ** i, 5_000));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  const all = [...got].sort((x, y) => x[0] - y[0]).flatMap(([, l]) => l);
  return { url, blocks: to - from + 1, windowSize: size, lanes, windows: windows.length, windowsDone: done, complete: done === windows.length, events: all.length, megabytes: Math.round(bytes / 1e4) / 100, retries, errors: [...errors].slice(0, 4), seconds: Math.round((performance.now() - t) / 100) / 10, ids: all.map((l) => `${l.transactionHash}:${Number(l.logIndex)}`) };
}
