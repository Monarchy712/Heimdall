import { encodeFunctionData, stringToHex, type Address } from "viem";
import { ACL_ABI, DISCLOSURE_ABI, OBSERVER_ABI, TOKEN_ABI_V1, TOKEN_ABI_V2, UNLIMITED } from "../lib/abi.js";
import { CHAIN, WILDCARD } from "../lib/chains.js";
import { low } from "./events.js";
import type { Hex } from "../lib/rpc.js";

/**
 * Unsigned calls with their meaning in plain English. Whoever holds the key sends them: the CLI, the web app, or a
 * multisig. This file has no Node import and never signs anything (cli/test/pure.test.ts).
 */
export interface Call {
  chainId: number;
  to: Address;
  data: Hex;
  /** what the holder is about to confirm */
  text: string;
}
const call = (to: string, data: Hex, text: string): Call => ({ chainId: CHAIN.id, to: to as Address, data, text });

/** Two contracts can have one symbol, so the sentence that the holder confirms names the contract too. */
const named = (symbol: string, contract: string) => (symbol.toLowerCase().includes(contract.toLowerCase()) ? symbol : `${symbol} (${contract})`);
/** `setOperator` with an expiry of 0: over since 1970, in both token layouts. */
export function endOperator(o: { token: string; symbol: string; operator: string; layout: 1 | 2 }): Call {
  const operator = o.operator as Address;
  const data = o.layout === 1 ? encodeFunctionData({ abi: TOKEN_ABI_V1, functionName: "setOperator", args: [operator, 0] }) : encodeFunctionData({ abi: TOKEN_ABI_V2, functionName: "setOperator", args: [operator, 0, UNLIMITED, "0x"] });
  return call(o.token, data, `End the right of ${o.operator} to move your ${named(o.symbol, o.token)}.`);
}

export const endDelegation = (o: { delegate: string; contract: string; scope: string }): Call =>
  call(CHAIN.acl, encodeFunctionData({ abi: ACL_ABI, functionName: "revokeDelegationForUserDecryption", args: [o.delegate as Address, o.contract as Address] }), `End the right of ${o.delegate} to decrypt what you can read on ${low(o.contract) === low(WILDCARD) ? o.scope : named(o.scope, o.contract)}.`);

export const endObserver = (o: { token: string; symbol: string; holder: string; observer: string }): Call =>
  call(o.token, encodeFunctionData({ abi: OBSERVER_ABI, functionName: "setObserver", args: [o.holder as Address, "0x0000000000000000000000000000000000000000"] }), `Remove ${o.observer} as the observer of your ${named(o.symbol, o.token)}.`);

/** One transaction for any number of amounts. */
export const allowAll = (amounts: Hex[], contract: string): Call =>
  call(
    CHAIN.acl,
    encodeFunctionData({ abi: ACL_ABI, functionName: "multicall", args: [amounts.map((h) => encodeFunctionData({ abi: ACL_ABI, functionName: "allow", args: [h, contract as Address] }))] }),
    `Let the disclosure contract ${contract} use ${amounts.length} payment${amounts.length === 1 ? "" : "s"}. This is permanent. The contract passes them on to nobody, but anyone you make your delegate for this contract could read them.`,
  );

export interface Scope {
  auditor: string;
  token: string;
  direction: "in" | "out";
  from: number;
  to: number;
  /** public text of at most 32 bytes */
  label: string;
}
const scopeArgs = (o: Scope) => [o.auditor as Address, o.token as Address, o.direction === "in" ? 0 : 1, BigInt(o.from), BigInt(o.to), stringToHex(o.label, { size: 32 })] as const;
const sentence = (o: Scope) => `the total of your payments ${o.direction === "in" ? "received" : "sent"} in blocks ${o.from} to ${o.to}`;

export const discloseCall = (contract: string, o: Scope, amounts: Hex[]): Call =>
  call(contract, encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "disclose", args: [...scopeArgs(o), amounts] }), `Show ${o.auditor} ${sentence(o)}: ${amounts.length} payments, and none of them alone. The auditor keeps the total for good.`);
export const openCall = (contract: string, o: Scope): Call => call(contract, encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "open", args: scopeArgs(o) }), `Start a disclosure for ${o.auditor}: ${sentence(o)}. Nothing can be read yet.`);
export const addCall = (contract: string, id: bigint, amounts: Hex[]): Call => call(contract, encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "add", args: [id, amounts] }), `Add ${amounts.length} payments to disclosure ${id}.`);
export const closeCall = (contract: string, id: bigint): Call => call(contract, encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "close", args: [id] }), `Close disclosure ${id} and give the auditor its total, for good.`);
export const cancelCall = (contract: string, id: bigint): Call => call(contract, encodeFunctionData({ abi: DISCLOSURE_ABI, functionName: "cancel", args: [id] }), `Cancel disclosure ${id}. The auditor never gets a total from it, and its payments can be used again.`);
