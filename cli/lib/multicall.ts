import { decodeFunctionResult, encodeFunctionData, parseAbi, type Abi, type Address } from "viem";
import type { Addr } from "../core/events.js";
import type { Hex, Rpc } from "./rpc.js";

/** Multicall3 at its usual address; `facts` checks that it has code on chain 97. */
export const MULTICALL3: Hex = "0xcA11bde05977b3631167028862bE2a173976CA11";
const MULTICALL_ABI = parseAbi(["struct Call { address target; bool allowFailure; bytes callData; }", "struct Result { bool success; bytes returnData; }", "function aggregate3(Call[] calls) payable returns (Result[])"]);

export interface View {
  to: Addr;
  abi: Abi | readonly unknown[];
  functionName: string;
  args: readonly unknown[];
}
export const encodeView = (v: View): Hex => encodeFunctionData({ abi: v.abi as Abi, functionName: v.functionName, args: v.args } as never);

/**
 * Many view calls in one request, all at the same block. Null where the contract reverts, has no such function, or returns
 * something else than the function says: any contract can do that, and it must not spoil the answers of the others (P7-F).
 */
export async function multicall(rpc: Rpc, views: View[], block: bigint): Promise<unknown[]> {
  if (!views.length) return [];
  const data = encodeFunctionData({ abi: MULTICALL_ABI, functionName: "aggregate3", args: [views.map((v) => ({ target: v.to as Address, allowFailure: true, callData: encodeView(v) }))] });
  const r = decodeFunctionResult({ abi: MULTICALL_ABI, functionName: "aggregate3", data: await rpc.call(MULTICALL3, data, block) });
  return r.map((x, i) => {
    if (!x.success || x.returnData === "0x") return null;
    try {
      return decodeFunctionResult({ abi: views[i]!.abi as Abi, functionName: views[i]!.functionName, data: x.returnData } as never) as unknown;
    } catch {
      return null;
    }
  });
}
