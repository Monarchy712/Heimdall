import { decodeEventLog, parseAbi, toEventSelector, type Address } from "viem";
import type { Hex, RawLog } from "./rpc.js";

/**
 * ACL surface. Copied from dependencies/@fhevm-forge-0.14.1/src/_host/_internal/interfaces/IACL.sol:42-115 (events and
 * functions); `handle` in `Allowed` is not indexed, so logs cannot be filtered by handle.
 */
export const ACL_ABI = parseAbi([
  "event Allowed(address indexed caller, address indexed account, bytes32 handle)",
  "event AllowedForDecryption(address indexed caller, bytes32[] handlesList)",
  "event DelegatedForUserDecryption(address indexed delegator, address indexed delegate, address contractAddress, uint64 delegationCounter, uint64 oldExpirationDate, uint64 newExpirationDate)",
  "event RevokedDelegationForUserDecryption(address indexed delegator, address indexed delegate, address contractAddress, uint64 delegationCounter, uint64 oldExpirationDate)",
  "event BlockedAccount(address indexed account)",
  "event UnblockedAccount(address indexed account)",
  "event DecryptionSignaturesInvalidated(address indexed account, uint256 beforeTimestamp)",
  "event Upgraded(address indexed implementation)",
  "event Initialized(uint64 version)",
  "event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner)",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
  "event Paused(address account)",
  "event Unpaused(address account)",
  "function getVersion() pure returns (string)",
  "function WILDCARD_DELEGATION_ADDRESS() view returns (address)",
  "function getFHEVMExecutorAddress() view returns (address)",
  "function paused() view returns (bool)",
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
  "function isAllowed(bytes32 handle, address account) view returns (bool)",
  "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
  "function getUserDecryptionDelegationExpirationDate(address delegator, address delegate, address contractAddress) view returns (uint64)",
  "function isHandleDelegatedForUserDecryption(address delegator, address delegate, address contractAddress, bytes32 handle) view returns (bool)",
  "function isAccountDenied(address account) view returns (bool)",
  "function decryptionSignatureInvalidatedBefore(address account) view returns (uint256)",
  "function allow(bytes32 handle, address account)",
  "function allowForDecryption(bytes32[] handlesList)",
  "function multicall(bytes[] data) returns (bytes[])",
  "function delegateForUserDecryption(address delegate, address contractAddress, uint64 expirationDate)",
  "function revokeDelegationForUserDecryption(address delegate, address contractAddress)",
]);

/** OpenZeppelin confidential-contracts 0.3.1 to 0.5.3, interfaces/IERC7984.sol:14,17. euint64 is a bytes32 handle. */
export const TOKEN_ABI_V1 = parseAbi([
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)",
  "event OperatorSet(address indexed holder, address indexed operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function setOperator(address operator, uint48 until)",
]);

/** OpenZeppelin master at bc5919b, interfaces/IERC7984.sol:15,18,47. A limit of ~0 means "no limit" (ERC7984.sol:49). */
export const TOKEN_ABI_V2 = parseAbi([
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 amount, bytes32 indexed memo)",
  "event OperatorSet(address indexed holder, address indexed operator, uint48 until, bytes32 limit)",
  "function isOperator(address holder, address spender) view returns (bool, bytes32)",
  "function setOperator(address operator, uint48 until, bytes32 limit, bytes inputProof)",
]);

/** OpenZeppelin confidential-contracts 0.5.3, ERC7984ObserverAccess: per-account observers set by the holder. */
export const OBSERVER_ABI = parseAbi([
  "event ERC7984ObserverAccessObserverSet(address account, address oldObserver, address newObserver)",
  "function observer(address account) view returns (address)",
  "function setObserver(address account, address newObserver)",
]);

export const TOKEN_ABI = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function underlying() view returns (address)",
]);

/** Zama's list of confidential tokens, at `CHAIN.registry` (@zama-fhe/sdk 3.10.0; read live on 22 Dec 2026: one pair). */
export const REGISTRY_ABI = parseAbi(["struct Pair { address tokenAddress; address confidentialTokenAddress; bool isValid; }", "function getTokenConfidentialTokenPairs() view returns (Pair[])"]);

/** src/ScopedDisclosure.sol. `cli/test/disclosure.test.ts` compares this with the compiled contract. */
/** Version 1 of the contract had no way to cancel, so its answer has one field less (commit bbb2c21, src/ScopedDisclosure.sol:21). */
export const DISCLOSURE_V1_ABI = parseAbi(["function disclosures(uint256 id) view returns (address holder, uint64 count, bool closed, address auditor, address token, bytes32 total)"]);
export const DISCLOSURE_ABI = parseAbi([
  "event Opened(uint256 indexed id, address indexed holder, address indexed auditor, address token, uint8 direction, uint256 firstBlock, uint256 lastBlock, bytes32 label)",
  "event Added(uint256 indexed id, bytes32[] amounts)",
  "event Closed(uint256 indexed id, bytes32 total, uint256 count)",
  "event Cancelled(uint256 indexed id)",
  "error BadAuditor(address auditor)",
  "error BadPeriod(uint256 firstBlock, uint256 lastBlock)",
  "error NotYourDisclosure(uint256 id)",
  "error AlreadyClosed(uint256 id)",
  "error AlreadyCancelled(uint256 id)",
  "error NoAmounts()",
  "error TooFewAmounts(uint256 count)",
  "error EmptyAmount()",
  "error AmountRepeated(bytes32 amount)",
  "error AmountUsedBefore(bytes32 amount, uint256 id)",
  "error AmountIsATotal(bytes32 amount)",
  "error AmountIsPublic(bytes32 amount)",
  "error HolderCannotRead(bytes32 amount)",
  "error AuditorCanRead(bytes32 amount)",
  "error AuditorIsDelegate(address delegator, address contractAddress)",
  "function open(address auditor, address token, uint8 direction, uint256 firstBlock, uint256 lastBlock, bytes32 label) returns (uint256 id)",
  "function add(uint256 id, bytes32[] amounts)",
  "function close(uint256 id)",
  "function disclose(address auditor, address token, uint8 direction, uint256 firstBlock, uint256 lastBlock, bytes32 label, bytes32[] amounts) returns (uint256 id)",
  "function cancel(uint256 id)",
  "function count() view returns (uint256)",
  "function disclosures(uint256 id) view returns (address holder, uint64 count, bool closed, bool cancelled, address auditor, address token, bytes32 total)",
  "function usedIn(bytes32 key) view returns (uint256 id)",
  "function isTotal(bytes32 amount) view returns (bool)",
]);

const sel = (abi: readonly unknown[], name: string): Hex =>
  toEventSelector((abi as { type: string; name?: string }[]).find((x) => x.type === "event" && x.name === name) as never);

export const TOPIC = {
  ALLOWED: sel(ACL_ABI, "Allowed"),
  ALLOWED_FOR_DECRYPTION: sel(ACL_ABI, "AllowedForDecryption"),
  DELEGATED: sel(ACL_ABI, "DelegatedForUserDecryption"),
  REVOKED: sel(ACL_ABI, "RevokedDelegationForUserDecryption"),
  UPGRADED: sel(ACL_ABI, "Upgraded"),
  TRANSFER_V1: sel(TOKEN_ABI_V1, "ConfidentialTransfer"),
  TRANSFER_V2: sel(TOKEN_ABI_V2, "ConfidentialTransfer"),
  OPERATOR_V1: sel(TOKEN_ABI_V1, "OperatorSet"),
  OPERATOR_V2: sel(TOKEN_ABI_V2, "OperatorSet"),
  OPENED: sel(DISCLOSURE_ABI, "Opened"),
  ADDED: sel(DISCLOSURE_ABI, "Added"),
  CLOSED: sel(DISCLOSURE_ABI, "Closed"),
  CANCELLED: sel(DISCLOSURE_ABI, "Cancelled"),
  OBSERVER_SET: sel(OBSERVER_ABI, "ERC7984ObserverAccessObserverSet"),
} as const;

/** Seen on chain 97: the topic of layout 1, but with the amount in the data instead of a topic (245 logs, one emitter). */
const TRANSFER_V1_PLAIN = parseAbi(["event ConfidentialTransfer(address indexed from, address indexed to, bytes32 amount)"]);

export const UNLIMITED: Hex = `0x${"f".repeat(64)}`;

export type TokenEvent =
  | { kind: "transfer"; layout: 1 | 2; from: Address; to: Address; amount: Hex; memo: Hex | null }
  | { kind: "operator"; layout: 1 | 2; holder: Address; operator: Address; until: number; limit: Hex | null };

/**
 * Decode a token log. The two layouts have different topic0 values, so the layout is read from the log itself.
 * `limit` is null when the operator has no limit (layout 1, or the ~0 marker in layout 2).
 * Returns null for any other event; throws if a known event does not decode.
 */
export function decodeTokenLog(l: Pick<RawLog, "topics" | "data">): TokenEvent | null {
  const t0 = l.topics[0];
  const layout = t0 === TOPIC.TRANSFER_V1 || t0 === TOPIC.OPERATOR_V1 ? 1 : t0 === TOPIC.TRANSFER_V2 || t0 === TOPIC.OPERATOR_V2 ? 2 : null;
  if (layout === null) return null;
  const topics = l.topics as [Hex, ...Hex[]];
  if (t0 === TOPIC.TRANSFER_V1 && topics.length === 3) {
    const d = decodeEventLog({ abi: TRANSFER_V1_PLAIN, topics, data: l.data, strict: true });
    return { kind: "transfer", layout: 1, from: d.args.from, to: d.args.to, amount: d.args.amount, memo: null };
  }
  if (layout === 1) {
    const d = decodeEventLog({ abi: TOKEN_ABI_V1, topics, data: l.data, strict: true });
    return d.eventName === "ConfidentialTransfer"
      ? { kind: "transfer", layout, from: d.args.from, to: d.args.to, amount: d.args.amount, memo: null }
      : { kind: "operator", layout, holder: d.args.holder, operator: d.args.operator, until: d.args.until, limit: null };
  }
  const d = decodeEventLog({ abi: TOKEN_ABI_V2, topics, data: l.data, strict: true });
  return d.eventName === "ConfidentialTransfer"
    ? { kind: "transfer", layout, from: d.args.from, to: d.args.to, amount: d.args.amount, memo: d.args.memo }
    : { kind: "operator", layout, holder: d.args.holder, operator: d.args.operator, until: d.args.until, limit: d.args.limit === UNLIMITED ? null : d.args.limit };
}

/** Decode an ACL log. Throws on an unknown topic: an event we do not understand must never be skipped silently. */
export function decodeAclLog(l: Pick<RawLog, "topics" | "data">) {
  return decodeEventLog({ abi: ACL_ABI, topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true });
}

/**
 * Every operation of the FHE executor that makes a new value, from dependencies/@fhevm-forge-0.14.1/src/_host/_internal/
 * interfaces/IFHEVMExecutor.sol:33-65. The block is part of each result, so the same operation later gives another handle
 * (`trivialEncrypt(0)` asked at two blocks, 22 Dec 2026). `VerifyInput` is left out on purpose: its handle comes from the
 * user's input, which can be sent twice.
 */
export const MADE_ABI = parseAbi([
  "event Cast(address indexed caller, bytes32 ct, uint8 toType, bytes32 result)",
  "event FheAdd(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheBitAnd(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheBitOr(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheBitXor(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheDiv(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheEq(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheGe(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheGt(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheIfThenElse(address indexed caller, bytes32 control, bytes32 ifTrue, bytes32 ifFalse, bytes32 result)",
  "event FheIsIn(address indexed caller, bytes32 value, bytes32[] values, bytes32 result)",
  "event FheLe(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheLt(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheMax(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheMin(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheMul(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheMulDiv(address indexed caller, bytes32 factor1, bytes32 factor2, bytes32 divisor, bytes1 scalarByte, bytes32 result)",
  "event FheNe(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheNeg(address indexed caller, bytes32 ct, bytes32 result)",
  "event FheNot(address indexed caller, bytes32 ct, bytes32 result)",
  "event FheRand(address indexed caller, uint8 randType, bytes16 seed, bytes32 result)",
  "event FheRandBounded(address indexed caller, uint256 upperBound, uint8 randType, bytes16 seed, bytes32 result)",
  "event FheRem(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheRotl(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheRotr(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheShl(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheShr(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheSub(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)",
  "event FheSum(address indexed caller, bytes32[] values, bytes32 result)",
  "event TrivialEncrypt(address indexed caller, uint256 pt, uint8 toType, bytes32 result)",
]);
