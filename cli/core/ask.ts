import type { Abi } from "viem";
import { ACL_ABI, OBSERVER_ABI, TOKEN_ABI_V1, TOKEN_ABI_V2, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import { messageOf, OurWords } from "../lib/errors.js";
import { pool } from "../lib/pool.js";
import { multicall, type View } from "../lib/multicall.js";
import type { Hex, Rpc } from "../lib/rpc.js";
import { low, type Addr } from "./events.js";
import type { Finding, Now } from "./fix.js";
import type { State } from "./reducer.js";

/** One question to the chain: is this permission there right now? The answer comes from a view function, not from events. */
export type Ask =
  | { type: "operator"; token: Addr; holder: Addr; operator: Addr; layout: 1 | 2 }
  | { type: "delegation"; delegator: Addr; delegate: Addr; contract: Addr }
  | { type: "observer"; token: Addr; account: Addr; observer: Addr }
  | { type: "value"; handle: Hex; account: Addr }
  | { type: "public"; handle: Hex };

const acl = (functionName: string, args: readonly unknown[]): View => ({ to: CHAIN.acl, abi: ACL_ABI as Abi, functionName, args });
export function viewOf(a: Ask): View {
  switch (a.type) {
    case "operator":
      return { to: a.token, abi: (a.layout === 2 ? TOKEN_ABI_V2 : TOKEN_ABI_V1) as Abi, functionName: "isOperator", args: [a.holder, a.operator] };
    case "delegation":
      return acl("getUserDecryptionDelegationExpirationDate", [a.delegator, a.delegate, a.contract]);
    case "observer":
      return { to: a.token, abi: OBSERVER_ABI as Abi, functionName: "observer", args: [a.account] };
    case "value":
      return acl("persistAllowed", [a.handle, a.account]);
    case "public":
      return acl("isAllowedForDecryption", [a.handle]);
  }
}
/** Null if the contract did not answer. */
export function yes(a: Ask, answer: unknown, timestamp: number): boolean | null {
  if (answer === null || answer === undefined) return null;
  switch (a.type) {
    case "operator":
      return a.layout === 2 ? (answer as [boolean, Hex])[0] : (answer as boolean);
    case "delegation":
      return (answer as bigint) > BigInt(timestamp); // over in the second it expires
    case "observer":
      return low(answer as string) === low(a.observer);
    default:
      return answer as boolean;
  }
}

/** All answers at one block, in one request for every 150 questions. */
export async function askAll(rpc: Rpc, asks: Ask[], block: number, timestamp: number): Promise<(boolean | null)[]> {
  const out: (boolean | null)[] = [];
  for (let i = 0; i < asks.length; i += 150) {
    const part = asks.slice(i, i + 150);
    const answers = await multicall(rpc, part.map(viewOf), BigInt(block));
    out.push(...part.map((a, k) => yes(a, answers[k], timestamp)));
  }
  return out;
}

const topic = (a: string): Hex => `0x${low(a).slice(2).padStart(64, "0")}`;
/**
 * What `refuseFix` has to know right before a fix is sent, read from the chain. `known`: the last change to the same
 * delegation in the history up to block `upTo`; later ones are looked up here.
 */
export async function lookNow(rpc: Rpc, f: Finding | undefined, signer: Addr, chainId: number, history: { known: number | null; upTo: number }): Promise<Now> {
  const block = Number(await rpc.blockNumber("latest"));
  const ask = f?.call ? f.ask[0]! : null;
  const [header, sent, waiting] = await Promise.all([rpc.getBlockHeader(BigInt(block)), rpc.nonce!(signer, "latest"), rpc.nonce!(signer, "pending")]);
  const active = ask ? (await askAll(rpc, [ask], block, Number(header.timestamp)))[0]! : false;
  if (active === null) throw new OurWords("the contract did not answer whether this permission is still there");
  let changedInBlock: number | null = null;
  if (ask?.type === "delegation") {
    const topics = [[TOPIC.DELEGATED, TOPIC.REVOKED], topic(ask.delegator), topic(ask.delegate)];
    // No public node takes more than 10,000 blocks in one question, and a page can be open for hours (P7-F).
    const from = Array.from({ length: Math.max(0, Math.ceil((block - history.upTo) / 10_000)) }, (_, i) => history.upTo + 1 + i * 10_000);
    const later = (await pool(from, 4, (a) => rpc.getLogs({ address: CHAIN.acl, topics }, BigInt(a), BigInt(Math.min(block, a + 9_999))))).flat();
    changedInBlock = Math.max(0, history.known ?? 0, ...later.map((l) => Number(l.blockNumber))) || null;
  }
  return { chainId, signer, block, active, changedInBlock, pending: waiting - sent };
}
/** The last block of the history in which a delegation from `holder` to the account of `f` changed. */
export const knownChange = (s: State, holder: Addr, f: Finding | undefined): number | null =>
  f ? Math.max(0, ...[...s.delegations.values()].filter((d) => d.delegator === low(holder) && d.delegate === low(f.account)).map((d) => d.pos.block)) || null : null;

export interface Confirmation {
  /** the provider that answered, which did not build the saved history; null when none did */
  by: string | null;
  block: number | null;
  ended: boolean | null;
  failed: { source: string; error: string }[];
}
/**
 * Ask providers that did not build the saved history whether a permission is over, at `block` or later. The builder is
 * never asked: it must not confirm its own work (ADR-012, ADR-015). The first one that answers decides.
 */
export async function confirmEnded(ask: Ask, sources: { name: string; rpc: Rpc }[], notAsked: string[], block: number, wait = 20_000): Promise<Confirmation> {
  const failed: Confirmation["failed"] = [];
  for (const s of sources.filter((x) => !notAsked.includes(x.name))) {
    try {
      const until = Date.now() + wait;
      let head = await s.rpc.blockNumber("latest");
      while (head < BigInt(block)) {
        if (Date.now() > until) throw new Error(`it is only at block ${head}`);
        await new Promise((r) => setTimeout(r, 500));
        head = await s.rpc.blockNumber("latest");
      }
      const header = await s.rpc.getBlockHeader(head);
      const [active] = await askAll(s.rpc, [ask], Number(head), Number(header.timestamp));
      if (active === null || active === undefined) throw new Error("the contract did not answer");
      return { by: s.name, block: Number(head), ended: !active, failed };
    } catch (e) {
      failed.push({ source: s.name, error: messageOf(e).slice(0, 200) });
    }
  }
  return { by: null, block: null, ended: null, failed };
}
