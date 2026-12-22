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
  /** ScopedDisclosure, every version this project deployed. No owner, no upgrade: each can only add up amounts (ADR-014). */
  disclosureContracts: ["0x9a602c8e7cd7ed9357b2e23d0704bd3d6ebeda1e", "0x1aa5af7cf5b5f083d06fee35f062571f86f26b88"],
  /** Tokens that this project deployed to show and to test problems (src/demo). None is in Zama's list. */
  demoTokens: ["0x7c80478deb1ddcef31d2f4f6a62b32942ec9924a", "0xcf7318d550d87aaf10420cc02cbd5508651e75e3", "0x1f5ee0ab9a936dde81d6db282b69d1ce4f0cd6db"],
  /** keccak256 of the code at those addresses, from data/deployments.json (cli/test/total.test.ts compares them). */
  disclosureCode: {
    "0x9a602c8e7cd7ed9357b2e23d0704bd3d6ebeda1e": "0x9ed69962396e9fd2abfb239a2302b42aa9c726bbcc1c7a94cbce3d8815ecae2b",
    "0x1aa5af7cf5b5f083d06fee35f062571f86f26b88": "0xafd26ec8dd2e6f8f0b1b8bf43070d0c5b7456f93bb28d2a8ca03e9717f7987f4",
  },
  /** First block at which the ACL proxy has code (found by binary search over eth_getCode). */
  aclDeployBlock: 139_783_775n,
} as const satisfies Record<string, unknown> & { acl: Address };

/** ACL.WILDCARD_DELEGATION_ADDRESS(); used as `contractAddress` in a delegation it covers every contract. */
export const WILDCARD: Address = "0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF";
