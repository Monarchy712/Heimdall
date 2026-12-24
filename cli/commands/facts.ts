import { redact } from "../lib/env.js";
import { createPublicClient, hexToBigInt, http, keccak256, parseAbi, stringToBytes, toHex, type Address } from "viem";
import { ACL_ABI, decodeAclLog, decodeTokenLog, TOKEN_ABI, TOPIC } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import type { Hex, Rpc } from "../lib/rpc.js";

/** EIP-1967: keccak256("eip1967.proxy.implementation") - 1, computed rather than typed in. */
const EIP1967_IMPL: Hex = toHex(hexToBigInt(keccak256(stringToBytes("eip1967.proxy.implementation"))) - 1n, { size: 32 });
const EXECUTOR_ABI = parseAbi(["function getHCULimitAddress() view returns (address)", "function getACLAddress() view returns (address)", "function getVersion() view returns (string)"]);
// dependencies/@fhevm-forge-0.14.1/src/_host/_internal/interfaces/ICleartextHCULimit.sol:248-253
const HCU_ABI = parseAbi([
  "function getMaxHCUDepthPerTx() view returns (uint48)",
  "function getMaxHCUPerTx() view returns (uint48)",
  "function getGlobalHCUCapPerBlock() view returns (uint48)",
  "function getVersion() view returns (string)",
]);

/** Read the deployed contracts at the latest block and decode recent real logs. Needs no history. */
export async function checkFacts(url: string, rpc: Rpc, logBlocks = 9_000n) {
  const c = createPublicClient({ chain: CHAIN.viem, transport: http(url, { batch: { batchSize: 25 }, timeout: 20_000 }) });
  const settle = async <T>(p: Promise<T>): Promise<T | { error: string }> => p.catch((e: { shortMessage?: string; message: string }) => ({ error: redact(e.shortMessage ?? e.message).slice(0, 140) }));
  const acl = { address: CHAIN.acl as Address, abi: ACL_ABI } as const;
  const block = await c.getBlock();
  const implOf = async (a: Address) => {
    const v = await c.getStorageAt({ address: a, slot: EIP1967_IMPL });
    return v && BigInt(v) !== 0n ? (`0x${v.slice(26)}` as Address) : null;
  };
  const token = async (address: Address) => ({
    address,
    name: await settle(c.readContract({ address, abi: TOKEN_ABI, functionName: "name" })),
    symbol: await settle(c.readContract({ address, abi: TOKEN_ABI, functionName: "symbol" })),
    decimals: await settle(c.readContract({ address, abi: TOKEN_ABI, functionName: "decimals" })),
    underlying: await settle(c.readContract({ address, abi: TOKEN_ABI, functionName: "underlying" })),
    implementation: await implOf(address),
  });
  const hcuAddr = await settle(c.readContract({ address: CHAIN.executor, abi: EXECUTOR_ABI, functionName: "getHCULimitAddress" }));
  const hcu = async (functionName: "getMaxHCUDepthPerTx" | "getMaxHCUPerTx" | "getGlobalHCUCapPerBlock" | "getVersion") =>
    typeof hcuAddr === "string" ? settle(c.readContract({ address: hcuAddr, abi: HCU_ABI, functionName })) : null;
  const [hcuImpl, executorImpl, version, wildcard, executor, paused, aclImpl, executorVersion, cUSDC, usdc, depth, perTx, perBlock, hcuVersion, kms, registry] = await Promise.all([
    typeof hcuAddr === "string" ? implOf(hcuAddr) : null,
    implOf(CHAIN.executor),
    settle(c.readContract({ ...acl, functionName: "getVersion" })),
    settle(c.readContract({ ...acl, functionName: "WILDCARD_DELEGATION_ADDRESS" })),
    settle(c.readContract({ ...acl, functionName: "getFHEVMExecutorAddress" })),
    settle(c.readContract({ ...acl, functionName: "paused" })),
    implOf(CHAIN.acl),
    settle(c.readContract({ address: CHAIN.executor, abi: EXECUTOR_ABI, functionName: "getVersion" })),
    token(CHAIN.cUSDCMock),
    token(CHAIN.USDCMock),
    hcu("getMaxHCUDepthPerTx"),
    hcu("getMaxHCUPerTx"),
    hcu("getGlobalHCUCapPerBlock"),
    hcu("getVersion"),
    c.getCode({ address: CHAIN.kmsVerifier }),
    c.getCode({ address: CHAIN.registry }),
  ]);

  const head = block.number;
  const [aclLogs, tokenLogs] = await Promise.all([
    rpc.getLogs({ address: CHAIN.acl, topics: [] }, head - logBlocks, head),
    rpc.getLogs({ address: CHAIN.cUSDCMock, topics: [] }, head - logBlocks, head),
  ]);
  const aclCounts: Record<string, number> = {};
  for (const l of aclLogs) {
    const n = decodeAclLog(l).eventName; // throws on an unknown or malformed log
    aclCounts[n] = (aclCounts[n] ?? 0) + 1;
  }
  const allowed = aclLogs.find((l) => l.topics[0] === TOPIC.ALLOWED);
  const layouts: Record<string, number> = {};
  for (const l of tokenLogs) {
    const d = decodeTokenLog(l);
    const k = d ? `${d.kind} layout ${d.layout}` : `other ${l.topics[0]}`;
    layouts[k] = (layouts[k] ?? 0) + 1;
  }
  const transfer = tokenLogs.find((l) => decodeTokenLog(l)?.kind === "transfer");
  return {
    chainId: await c.getChainId(),
    block: head,
    acl: { address: CHAIN.acl, version, implementation: aclImpl, paused, wildcard, wildcardMatches: wildcard === WILDCARD, executor, executorMatches: executor === CHAIN.executor },
    hcuLimit: { address: hcuAddr, implementation: hcuImpl, version: hcuVersion, maxDepthPerTx: depth, maxPerTx: perTx, capPerBlock: perBlock },
    executor: { version: executorVersion, implementation: executorImpl },
    kmsVerifierCodeBytes: kms ? kms.length / 2 - 1 : 0,
    registryCodeBytes: registry ? registry.length / 2 - 1 : 0,
    tokens: { cUSDCMock: cUSDC, USDCMock: usdc },
    recentLogs: {
      fromBlock: head - logBlocks,
      toBlock: head,
      aclDecoded: aclLogs.length,
      aclEvents: aclCounts,
      cUSDCMockEvents: layouts,
      sampleAllowed: allowed && { tx: allowed.transactionHash, topics: allowed.topics.length, dataBytes: allowed.data.length / 2 - 1 },
      sampleTransfer: transfer && { tx: transfer.transactionHash, topics: transfer.topics.length, dataBytes: transfer.data.length / 2 - 1 },
    },
  };
}
