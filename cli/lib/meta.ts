import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { toEvent, type Addr } from "../core/events.js";
import type { Meta } from "../core/tape.js";
import { messageOf } from "./errors.js";
import { patient, type Patience } from "./patient.js";
import { pool } from "./pool.js";
import type { Hex, Rpc } from "./rpc.js";
import type { SlimLog } from "./slim.js";

const NAMES = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);

/** A token's own text is untrusted: keep short printable ASCII only. */
export const cleanSymbol = (s: string) => s.replace(/[^\x21-\x7e]/g, "").slice(0, 16);

/** Every address in the events that Heimdall describes as a contract or a wallet, and every token. */
export function addressesIn(logs: SlimLog[]): { all: Addr[]; tokens: Addr[] } {
  const accounts = new Set<Addr>();
  const tokens = new Set<Addr>();
  for (const l of logs) {
    const e = toEvent(l);
    if (e.kind === "allow") accounts.add(e.caller).add(e.account);
    else if (e.kind === "public") accounts.add(e.caller);
    else if (e.kind === "delegate" || e.kind === "revoke") accounts.add(e.delegator).add(e.delegate);
    else if (e.kind === "operator") accounts.add(e.operator);
    if ("token" in e) tokens.add(e.token);
  }
  return { all: [...new Set([...accounts, ...tokens])].sort(), tokens: [...tokens].sort() };
}

/** Which accounts are contracts, and what tokens call themselves, at a block. `only` limits it to some addresses. */
export async function readMeta(rpc: Rpc, logs: SlimLog[], block: bigint, only?: Addr[], o: Patience & { concurrency?: number } = {}): Promise<Meta> {
  const found = addressesIn(logs);
  const wanted = only && new Set<string>(only);
  const all = wanted ? found.all.filter((a) => wanted.has(a)) : found.all;
  const list = wanted ? found.tokens.filter((a) => wanted.has(a)) : found.tokens;
  // 0xef0100 marks a wallet that delegated its code (EIP-7702); it is still a wallet.
  const code = await pool(all, o.concurrency ?? 60, (a) => patient(() => rpc.getCode(a, block), o));
  const contracts = all.filter((_, i) => code[i] !== "0x" && !code[i]!.startsWith("0xef0100"));
  const read = async (to: Hex, functionName: "symbol" | "decimals") => {
    const data = await patient(() => rpc.call(to, encodeFunctionData({ abi: NAMES, functionName }), block), o).catch((e: unknown) => {
      if (/revert|invalid opcode|out of gas|invalid jump/i.test(messageOf(e))) return "0x" as Hex; // the contract has no such function
      throw e;
    });
    try {
      return decodeFunctionResult({ abi: NAMES, functionName, data });
    } catch {
      return null; // not the answer of such a function
    }
  };
  const named = await pool(list, Math.min(20, o.concurrency ?? 20), async (t) => [t, { symbol: cleanSymbol(String((await read(t, "symbol")) ?? "")), decimals: (await read(t, "decimals")) as number | null }] as const);
  return { contracts, tokens: Object.fromEntries(named) };
}
