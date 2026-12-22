import type { Address } from "viem";
import { bscTestnet as viemBscTestnet } from "viem/chains";

/**
 * Chain 97 configuration. Sources (docs/VERIFICATION_LEDGER.md has the evidence):
 * - ACL, KMSVerifier, coprocessor: dependencies/@fhevm-solidity-0.14.9/config/ZamaConfig.sol `_getBscTestnetConfig`
 * - registry, relayer: @zama-fhe/sdk 3.10.0 `chains.bscTestnet`
 */
export const CHAIN = {
  id: 97,
  name: "bsc-testnet",
  viem: viemBscTestnet,
  rpcEnv: "RPC_BSC_TESTNET",
  acl: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
  executor: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08",
  kmsVerifier: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
  registry: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
  relayerUrl: "https://relayer.testnet.zama.org",
  cUSDCMock: "0xbD875FBC6048461f703691793049Da082CeF9e78",
  USDCMock: "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc",
  /** First block at which the ACL proxy has code (found by binary search over eth_getCode). */
  aclDeployBlock: 139_783_775n,
} as const satisfies Record<string, unknown> & { acl: Address };

/** ACL.WILDCARD_DELEGATION_ADDRESS(); used as `contractAddress` in a delegation it covers every contract. */
export const WILDCARD: Address = "0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF";
