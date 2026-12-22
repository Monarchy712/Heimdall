import { errorMessage } from "./log.js";
import { isMissingHistory, isRateLimit } from "./logs.js";
import type { Hex, LogFilter, Rpc } from "./rpc.js";
import { TOPIC } from "./abi.js";

/**
 * ADR-003. Some public BSC testnet endpoints are pruned and answer old eth_getLogs calls with an empty list instead of
 * an error, which a scanner would record as "covered, no events". Before any scan the endpoint must prove that it holds
 * history back to the ACL's first block:
 *   1. the ACL has code at its deploy block and none in the block before (archive state, checked in both directions);
 *   2. the ACL's own proxy `Upgraded` log is returned from its deploy block (old logs are really served).
 */
export interface HistoryCheck {
  ok: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
}

export class HistoryError extends Error {}

export interface HistoryOptions {
  tries?: number;
  waitMs?: number;
  /**
   * Check old logs only. Enough for a source that only supplies logs to compare with the tape. A node that says it has
   * no history is asked again (another node may answer next time), but an empty answer still fails at once.
   */
  logsOnly?: boolean;
}

/** A rate limit says nothing about history, so wait and ask again instead of counting it as a failed check. */
async function patient<T>(f: () => Promise<T>, waitMs: number, alsoRetry: (m: string) => boolean = () => false): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const m = errorMessage(e);
      if (i >= 6 || !(isRateLimit(m) || alsoRetry(m))) throw e;
      await new Promise((r) => setTimeout(r, waitMs * 2 ** i));
    }
  }
}

export async function checkHistory(rpc: Rpc, acl: Hex, deployBlock: bigint, { tries = 3, waitMs = 1_000, logsOnly = false }: HistoryOptions = {}): Promise<HistoryCheck> {
  const checks: HistoryCheck["checks"] = [];
  // Load-balanced endpoints mix pruned and archive nodes, so every one of `tries` answers has to be right.
  const all = async (name: string, f: () => Promise<{ ok: boolean; detail: string }>) => {
    const rs = await Promise.all(
      Array.from({ length: tries }, () => patient(f, waitMs, logsOnly ? isMissingHistory : undefined).catch((e: unknown) => ({ ok: false, detail: errorMessage(e).slice(0, 160) }))),
    );
    const bad = rs.find((r) => !r.ok);
    checks.push({ name, ok: !bad, detail: (bad ?? rs[0])?.detail ?? "" });
  };
  const size = (c: Hex) => c.length / 2 - 1;
  if (!logsOnly) await all("code at deploy block", async () => {
    const n = size(await rpc.getCode(acl, deployBlock));
    return { ok: n > 0, detail: `${n} bytes` };
  });
  if (!logsOnly) await all("no code one block earlier", async () => {
    const n = size(await rpc.getCode(acl, deployBlock - 1n));
    return { ok: n === 0, detail: `${n} bytes` };
  });
  await all("ACL log served from deploy block", async () => {
    const filter: LogFilter = { address: acl, topics: [TOPIC.UPGRADED] };
    const logs = await rpc.getLogs(filter, deployBlock, deployBlock);
    return { ok: logs.length > 0, detail: `${logs.length} Upgraded log(s)` };
  });
  return { ok: checks.every((c) => c.ok), checks };
}

export async function requireHistory(rpc: Rpc, acl: Hex, deployBlock: bigint, o: HistoryOptions = {}): Promise<void> {
  const h = await checkHistory(rpc, acl, deployBlock, o);
  if (!h.ok) {
    const why = h.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join("; ");
    throw new HistoryError(`this RPC does not hold chain history back to block ${deployBlock} (${why})`);
  }
}
