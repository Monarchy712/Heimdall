import { CHAIN } from "../lib/chains.js";
import { checkHistory, type HistoryCheck } from "../lib/history.js";
import { errorMessage } from "../lib/log.js";
import type { Rpc } from "../lib/rpc.js";

export interface ProbeReport {
  chainId: number;
  head: bigint;
  aclDeployBlock: bigint;
  blocksSinceDeploy: bigint;
  largestLogRange: number;
  fullScanCalls: number | null;
  history: HistoryCheck;
  ok: boolean;
}

/** Read-only capability check for the configured RPC. Never prints the URL. */
export async function probeRpc(rpc: Rpc): Promise<ProbeReport> {
  const [chainId, head] = await Promise.all([rpc.chainId(), rpc.blockNumber("latest")]);
  const tryRange = async (n: number) => {
    try {
      await rpc.getLogs({ address: CHAIN.acl, topics: [] }, head - BigInt(n) + 1n, head);
      return n;
    } catch (e) {
      errorMessage(e);
      return 0;
    }
  };
  const [ranges, history] = await Promise.all([
    Promise.all([10, 100, 1_000, 5_000, 10_000, 50_000].map(tryRange)),
    checkHistory(rpc, CHAIN.acl, CHAIN.aclDeployBlock),
  ]);
  const largestLogRange = Math.max(...ranges);
  const blocksSinceDeploy = head - CHAIN.aclDeployBlock + 1n;
  return {
    chainId,
    head,
    aclDeployBlock: CHAIN.aclDeployBlock,
    blocksSinceDeploy,
    largestLogRange,
    fullScanCalls: largestLogRange ? Math.ceil(Number(blocksSinceDeploy) / largestLogRange) : null,
    history,
    ok: chainId === CHAIN.id && largestLogRange >= 1_000 && history.ok,
  };
}
