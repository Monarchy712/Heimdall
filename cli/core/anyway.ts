import { decodeFunctionData, encodeFunctionResult, type Hex } from "viem";
import { ACL_ABI } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { low } from "./events.js";

/**
 * "Ask Zama's network anyway" (P6-B3). Zama's SDK reads the access list before it asks the relayer, so a refusal by that
 * check proves nothing about the network. Here the check's own questions to the list are answered with "yes", in the page
 * and only for this one request. Everything else is the real chain. The signed request then leaves for the relayer, and
 * the network decides by itself. This is no trick that opens anything: whoever has a wallet can send the same request.
 */
export function yesToTheCheck(method: string, params: readonly unknown[]): Hex | null {
  const q = params[0] as { to?: string; data?: Hex } | undefined;
  if (method !== "eth_call" || !q?.to || !q.data || low(q.to) !== low(CHAIN.acl)) return null;
  let name: string;
  try {
    name = decodeFunctionData({ abi: ACL_ABI, data: q.data }).functionName;
  } catch {
    return null;
  }
  if (name === "persistAllowed" || name === "isHandleDelegatedForUserDecryption") return encodeFunctionResult({ abi: ACL_ABI, functionName: name, result: true });
  if (name === "getUserDecryptionDelegationExpirationDate") return encodeFunctionResult({ abi: ACL_ABI, functionName: name, result: 2n ** 64n - 1n });
  return null;
}
