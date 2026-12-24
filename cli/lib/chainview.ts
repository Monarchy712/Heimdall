import { concat, encodeAbiParameters, hexToBytes } from "viem";
import { low, type Addr } from "../core/events.js";
import type { ChainView, DelegationKey, HandleQuestion, OperatorQuestion } from "../core/verify.js";
import { ACL_ABI, OBSERVER_ABI, TOKEN_ABI, TOKEN_ABI_V1, TOKEN_ABI_V2, UNLIMITED } from "./abi.js";
import { CHAIN } from "./chains.js";
import { isFatal, messageOf } from "./errors.js";
import { ACL_MATRIX_CODE } from "./matrix-bytecode.js";
import { multicall, type View } from "./multicall.js";
import { pool } from "./pool.js";
import type { Hex, Rpc } from "./rpc.js";

/** Creation code may be at most 49,152 bytes (EIP-3860), and one call has to stay inside common eth_call gas caps. */
const MAX_ARG_BYTES = 45_000;
const MAX_PAIRS = 8_000;

const retry = async <T>(f: () => Promise<T>): Promise<T> => {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (i >= 5 || isFatal(messageOf(e)) || /revert|pruned/i.test(messageOf(e))) throw e;
      await new Promise((r) => setTimeout(r, 300 * 2 ** i));
    }
  }
};

export function matrixCall(handles: Hex[], accounts: Addr[]): Hex {
  return concat([ACL_MATRIX_CODE, encodeAbiParameters([{ type: "address" }, { type: "bytes32[]" }, { type: "address[]" }], [CHAIN.acl, handles, accounts])]);
}
/** Bit k of the answer, after the leading 0x01 byte. */
export function matrixBits(answer: Hex, bits: number): (k: number) => boolean {
  const b = hexToBytes(answer);
  if (b[0] !== 1 || b.length !== 1 + Math.ceil(bits / 8)) throw new Error(`unexpected matrix answer of ${b.length} bytes for ${bits} bits`);
  return (k) => (b[1 + (k >> 3)]! & (0x80 >> (k & 7))) !== 0;
}

/**
 * The chain's own answers, all through view functions at a given block. Nothing here comes from the event list.
 * `maxPairs` is how many access checks fit in one call before the provider's gas limit stops it.
 */
export function chainView(rpc: Rpc, { concurrency = 8, maxPairs = MAX_PAIRS } = {}): ChainView & { calls: () => number } {
  let calls = 0;
  const many = async (block: number, qs: View[], silent = false): Promise<unknown[]> => {
    const chunks: View[][] = [];
    for (let i = 0; i < qs.length; i += 150) chunks.push(qs.slice(i, i + 150));
    const parts = await pool(chunks, concurrency, async (c) => {
      calls++;
      const r = await retry(() => multicall(rpc, c, BigInt(block)));
      const none = r.indexOf(null);
      if (none >= 0 && !silent) throw new Error(`${c[none]!.functionName} failed on ${c[none]!.to} at block ${block}`);
      return r;
    });
    return parts.flat();
  };
  const acl = low(CHAIN.acl);
  return {
    calls: () => calls,
    async header(block) {
      calls++;
      const h = await retry(() => rpc.getBlockHeader(BigInt(block)));
      return { hash: h.hash, timestamp: Number(h.timestamp) };
    },
    async matrix(block, handles, accounts) {
      const open = new Uint8Array(handles.length);
      const allowed = new Uint8Array(handles.length * accounts.length);
      const nh = Math.max(1, Math.min(handles.length, maxPairs >= MAX_PAIRS ? 200 : 50));
      const na = Math.max(1, Math.min(accounts.length, Math.floor(maxPairs / nh), Math.floor(MAX_ARG_BYTES / 32) - nh));
      const jobs: [number, number][] = [];
      for (let i = 0; i < handles.length; i += nh) for (let j = 0; j < Math.max(accounts.length, 1); j += na) jobs.push([i, j]);
      await pool(jobs, concurrency, async ([i, j]) => {
        const hs = handles.slice(i, i + nh);
        const as = accounts.slice(j, j + na);
        calls++;
        const bit = matrixBits(await retry(() => rpc.run!(matrixCall(hs, as), BigInt(block))), hs.length * (as.length + 1));
        let k = 0;
        for (let x = 0; x < hs.length; x++) {
          open[i + x] = bit(k++) ? 1 : 0;
          for (let y = 0; y < as.length; y++) allowed[(i + x) * accounts.length + j + y] = bit(k++) ? 1 : 0;
        }
      });
      return { open, allowed };
    },
    delegationExpiry: async (block, qs: DelegationKey[]) => (await many(block, qs.map((q) => ({ to: acl, abi: ACL_ABI, functionName: "getUserDecryptionDelegationExpirationDate", args: [q.delegator, q.delegate, q.contract] })))) as bigint[],
    handleDelegated: async (block, qs: HandleQuestion[]) => (await many(block, qs.map((q) => ({ to: acl, abi: ACL_ABI, functionName: "isHandleDelegatedForUserDecryption", args: [q.delegator, q.delegate, q.contract, q.handle] })))) as boolean[],
    denied: async (block, accounts) => (await many(block, accounts.map((a) => ({ to: acl, abi: ACL_ABI, functionName: "isAccountDenied", args: [a] })))) as boolean[],
    async operator(block, qs: OperatorQuestion[]) {
      const r = await many(block, qs.map((q) => ({ to: q.token, abi: q.layout === 1 ? TOKEN_ABI_V1 : TOKEN_ABI_V2, functionName: "isOperator", args: [q.holder, q.operator] })), true);
      return r.map((x) => (x === null ? null : Array.isArray(x) ? { active: x[0] as boolean, limit: x[0] && x[1] !== UNLIMITED ? low(x[1] as Hex) : null } : { active: x as boolean, limit: null }));
    },
    balance: async (block, qs) => ((await many(block, qs.map((q) => ({ to: q.token, abi: TOKEN_ABI, functionName: "confidentialBalanceOf", args: [q.holder] })), true)) as (Hex | null)[]).map((x) => x && low(x)),
    observer: async (block, qs) => ((await many(block, qs.map((q) => ({ to: q.token, abi: OBSERVER_ABI, functionName: "observer", args: [q.account] })), true)) as (Hex | null)[]).map((x) => x && low(x)),
    async isContract(block, accounts) {
      calls += accounts.length;
      const code = await pool(accounts, 60, (a) => retry(() => rpc.getCode(a, BigInt(block))));
      return code.map((c) => c !== "0x" && !c.startsWith("0xef0100"));
    },
  };
}
