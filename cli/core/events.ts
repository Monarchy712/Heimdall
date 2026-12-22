import { decodeEventLog } from "viem";
import { decodeAclLog, decodeTokenLog, OBSERVER_ABI, TOPIC } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/windows.js";

/** Lowercase address. All of core compares addresses in this form. */
export type Addr = Hex;
export const low = (a: string): Addr => a.toLowerCase() as Addr;

/** Where an event sits in the chain. This is the only order Heimdall uses: (block, tx index, log index). */
export interface Pos {
  block: number;
  tx: number;
  log: number;
  hash: Hex;
}

export type Ev = Pos &
  (
    | { kind: "allow"; caller: Addr; account: Addr; handle: Hex }
    | { kind: "public"; caller: Addr; handles: Hex[] }
    | { kind: "delegate"; delegator: Addr; delegate: Addr; contract: Addr; counter: bigint; oldExpiry: bigint; newExpiry: bigint }
    | { kind: "revoke"; delegator: Addr; delegate: Addr; contract: Addr; counter: bigint; oldExpiry: bigint }
    | { kind: "deny"; account: Addr; denied: boolean }
    | { kind: "admin"; name: string }
    | { kind: "transfer"; token: Addr; layout: 1 | 2; from: Addr; to: Addr; amount: Hex }
    | { kind: "operator"; token: Addr; layout: 1 | 2; holder: Addr; operator: Addr; until: number; limit: Hex | null }
    | { kind: "observer"; token: Addr; account: Addr; previous: Addr; current: Addr }
    | { kind: "malformed"; token: Addr; topic: Hex }
  );

const ACL = low(CHAIN.acl);
const WORD = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x0{24}[0-9a-f]{40}$/;

/**
 * Raw log to typed event. An ACL event that Heimdall does not know throws (CLAUDE.md rule 7). A token event is different:
 * anyone can emit a look-alike, so one that does not decode is kept as "malformed" and counted in the report.
 */
export function toEvent(l: SlimLog): Ev {
  const [block, tx, logIndex, hash, emitter, topics, data] = l;
  const pos: Pos = { block, tx, log: logIndex, hash };
  if (emitter === ACL) {
    // Four of five events are this one. In its only regular form nothing is left to decode (test: same as the decoder).
    if (topics[0] === TOPIC.ALLOWED && topics.length === 3 && WORD.test(data) && ADDRESS.test(topics[1]!) && ADDRESS.test(topics[2]!))
      return { ...pos, kind: "allow", caller: `0x${topics[1]!.slice(26)}`, account: `0x${topics[2]!.slice(26)}`, handle: data };
    const e = decodeAclLog({ topics, data });
    switch (e.eventName) {
      case "Allowed":
        return { ...pos, kind: "allow", caller: low(e.args.caller), account: low(e.args.account), handle: low(e.args.handle) };
      case "AllowedForDecryption":
        return { ...pos, kind: "public", caller: low(e.args.caller), handles: e.args.handlesList.map(low) };
      case "DelegatedForUserDecryption":
        return { ...pos, kind: "delegate", delegator: low(e.args.delegator), delegate: low(e.args.delegate), contract: low(e.args.contractAddress), counter: e.args.delegationCounter, oldExpiry: e.args.oldExpirationDate, newExpiry: e.args.newExpirationDate };
      case "RevokedDelegationForUserDecryption":
        return { ...pos, kind: "revoke", delegator: low(e.args.delegator), delegate: low(e.args.delegate), contract: low(e.args.contractAddress), counter: e.args.delegationCounter, oldExpiry: e.args.oldExpirationDate };
      case "BlockedAccount":
      case "UnblockedAccount":
        return { ...pos, kind: "deny", account: low(e.args.account), denied: e.eventName === "BlockedAccount" };
      default:
        return { ...pos, kind: "admin", name: e.eventName };
    }
  }
  try {
    // The compiler never writes anything before an address. A contract that does is not found by a search for that
    // address, and other programs read it differently, so its event says nothing (P6-C2).
    const addresses = topics[0] === TOPIC.OBSERVER_SET ? [...topics.slice(1), ...(data.slice(2).match(/.{64}/g) ?? []).map((w) => `0x${w}`)] : topics.slice(1, 3);
    if (addresses.some((w) => !ADDRESS.test(low(w)))) throw new Error("not an address");
    if (topics[0] === TOPIC.OBSERVER_SET) {
      const e = decodeEventLog({ abi: OBSERVER_ABI, topics: topics as [Hex, ...Hex[]], data, strict: true });
      return { ...pos, kind: "observer", token: emitter, account: low(e.args.account), previous: low(e.args.oldObserver), current: low(e.args.newObserver) };
    }
    const e = decodeTokenLog({ topics, data });
    if (e?.kind === "transfer") return { ...pos, kind: "transfer", token: emitter, layout: e.layout, from: low(e.from), to: low(e.to), amount: low(e.amount) };
    if (e?.kind === "operator") return { ...pos, kind: "operator", token: emitter, layout: e.layout, holder: low(e.holder), operator: low(e.operator), until: Number(e.until), limit: e.limit && low(e.limit) };
  } catch {
    // falls through to "malformed"
  }
  return { ...pos, kind: "malformed", token: emitter, topic: topics[0] ?? "0x" };
}

export const before = (a: Pos, b: Pos) => a.block - b.block || a.tx - b.tx || a.log - b.log;

/** One line that identifies an event for a person: what it says and where to find it. */
export function describe(e: Ev): string {
  const at = `block ${e.block}, log ${e.log}, tx ${e.hash}`;
  switch (e.kind) {
    case "allow":
      return `Allowed(caller ${e.caller}, account ${e.account}, handle ${e.handle}) at ${at}`;
    case "public":
      return `AllowedForDecryption(caller ${e.caller}, ${e.handles.length} handle(s)) at ${at}`;
    case "delegate":
      return `DelegatedForUserDecryption(delegator ${e.delegator}, delegate ${e.delegate}, contract ${e.contract}, until ${e.newExpiry}) at ${at}`;
    case "revoke":
      return `RevokedDelegationForUserDecryption(delegator ${e.delegator}, delegate ${e.delegate}, contract ${e.contract}) at ${at}`;
    case "transfer":
      return `ConfidentialTransfer(token ${e.token}, from ${e.from}, to ${e.to}, amount ${e.amount}) at ${at}`;
    case "operator":
      return `OperatorSet(token ${e.token}, holder ${e.holder}, operator ${e.operator}, until ${e.until}) at ${at}`;
    case "observer":
      return `ObserverSet(token ${e.token}, account ${e.account}, observer ${e.current}) at ${at}`;
    default:
      return `${e.kind} event at ${at}`;
  }
}
