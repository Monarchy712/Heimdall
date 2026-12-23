import { concat, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, parseAbi } from "viem";
import { toEvent, type Addr } from "../core/events.js";
import type { Meta } from "../core/tape.js";
import { isRateLimit, messageOf } from "./errors.js";
import { HAS_CODE } from "./matrix-bytecode.js";
import { patient, type Patience } from "./patient.js";
import { pool } from "./pool.js";
import type { Hex, Rpc } from "./rpc.js";
import type { SlimLog } from "./slim.js";

const NAMES = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);

/** A token's own text is untrusted: keep short printable ASCII only. */
export const cleanSymbol = (s: string) => s.replace(/[^\x21-\x7e]/g, "").slice(0, 16);

/** Addresses per question. Creation code may have 49,152 bytes (EIP-3860), and each address needs 32. */
const PER_CALL = 1_000;
/**
 * Which addresses are contracts at a block. Anybody can write any number of addresses into an event, so many of them are
 * asked about in one call (src/verify/HasCode.sol). A provider that cannot do that is asked one by one.
 */
export async function haveCode(rpc: Rpc, all: Addr[], block: bigint, o: Patience & { concurrency?: number } = {}): Promise<Set<Addr>> {
  const out = new Set<Addr>();
  const oneByOne = (list: Addr[]) =>
    pool(list, o.concurrency ?? 60, async (a) => {
      const code = await patient(() => rpc.getCode(a, block), o);
      // 0xef0100 marks a wallet that delegated its code (EIP-7702); it is still a wallet.
      if (code !== "0x" && !code.startsWith("0xef0100")) out.add(a);
    });
  if (!rpc.run || all.length <= 20) return void (await oneByOne(all)), out;
  const chunks = Array.from({ length: Math.ceil(all.length / PER_CALL) }, (_, i) => all.slice(i * PER_CALL, (i + 1) * PER_CALL));
  await pool(chunks, 4, async (list) => {
    let answer: Hex;
    try {
      answer = await patient(() => rpc.run!(concat([HAS_CODE, encodeAbiParameters([{ type: "address[]" }], [list])]), block), o);
    } catch (e) {
      if (isRateLimit(messageOf(e))) throw e;
      return void (await oneByOne(list));
    }
    if (answer.length !== 2 + 2 * (1 + list.length) || !/^0x01(0[01])*$/.test(answer)) throw new Error("a provider gave an unexpected answer about which addresses are contracts");
    list.forEach((a, i) => answer[5 + 2 * i] === "1" && out.add(a));
  });
  return out;
}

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

/**
 * What a longer history has to ask about. A contract stays one, but a wallet can get code later, as a smart wallet does
 * that was paid before it existed. So every address that is no contract yet is asked about again, 1,000 in one question.
 * And every token without a name: a contract can send its first token event long after it was first seen.
 */
export function toAsk(all: SlimLog[], old: Meta): Addr[] {
  const known = new Set<string>(old.contracts);
  const found = addressesIn(all);
  return [...new Set([...found.all.filter((a) => !known.has(a)), ...found.tokens.filter((t) => !old.tokens[t])])];
}

/** Which accounts are contracts, and what tokens call themselves, at a block. `only` limits it to some addresses. */
export async function readMeta(rpc: Rpc, logs: SlimLog[], block: bigint, only?: Addr[], o: Patience & { concurrency?: number } = {}): Promise<Meta> {
  const found = addressesIn(logs);
  const wanted = only && new Set<string>(only);
  const all = wanted ? found.all.filter((a) => wanted.has(a)) : found.all;
  const list = wanted ? found.tokens.filter((a) => wanted.has(a)) : found.tokens;
  const code = await haveCode(rpc, all, block, o);
  const contracts = all.filter((a) => code.has(a));
  const read = async (to: Hex, functionName: "symbol" | "decimals") => {
    const data = await patient(() => rpc.call(to, encodeFunctionData({ abi: NAMES, functionName }), block), o).catch((e: unknown) => {
      // Every way in which a contract can fail, in the words of the providers' different clients: it has no such function.
      if (/revert|EVM error|opcode|out of gas|invalid jump|stack (under|over)flow|stack limit/i.test(messageOf(e))) return "0x" as Hex;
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
