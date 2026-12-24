import { CHAIN } from "../lib/chains.js";
import { checkHistory, type HistoryCheck } from "../lib/history.js";
import { errorMessage } from "../lib/log.js";
import type { Rpc } from "../lib/rpc.js";
import { TOKEN_STREAM } from "../lib/windows.js";

export interface ProbeReport {
  chainId: number;
  head: bigint;
  aclDeployBlock: bigint;
  blocksSinceDeploy: bigint;
  largestLogRange: number;
  fullScanCalls: number | null;
  history: HistoryCheck;
  /** does it answer log questions that name no contract? null: not asked, because nothing needs it here */
  openLogs: boolean | null;
  ok: boolean;
}

/** Read-only capability check for the configured RPC. Never prints the URL. `open`: this one also has to give the events of all contracts at once. */
export async function probeRpc(rpc: Rpc, open = false): Promise<ProbeReport> {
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
  const [ranges, history, openLogs] = await Promise.all([
    Promise.all([10, 100, 1_000, 5_000, 10_000, 50_000].map(tryRange)),
    checkHistory(rpc, CHAIN.acl, CHAIN.aclDeployBlock),
    open ? rpc.getLogs(TOKEN_STREAM.filter, head - 99n, head).then(() => true, (e) => (errorMessage(e), false)) : null,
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
    openLogs,
    ok: chainId === CHAIN.id && largestLogRange >= 1_000 && history.ok && openLogs !== false,
  };
}
