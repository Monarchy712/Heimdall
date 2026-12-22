import { TOPIC } from "./abi.js";
import type { Hex, RawLog } from "./rpc.js";

/** A raw log without redundant fields: [block, tx index, log index, tx hash, emitter, topics, data]. */
export type SlimLog = [block: number, tx: number, log: number, hash: Hex, emitter: Hex, topics: Hex[], data: Hex];
/** Every event of a confidential token that Heimdall reads. */
export const TOKEN_TOPICS = [TOPIC.TRANSFER_V1, TOPIC.TRANSFER_V2, TOPIC.OPERATOR_V1, TOPIC.OPERATOR_V2, TOPIC.OBSERVER_SET];
/**
 * The most data of a token's event that is kept: eight words, "0x" included. The real events have three at most. Anybody
 * can emit a look-alike with a megabyte behind it, and it would be on the site for ever (P6-C5).
 */
const MOST_DATA = 2 + 8 * 64;
export const slim = (l: RawLog): SlimLog => [
  Number(l.blockNumber),
  Number(l.transactionIndex),
  Number(l.logIndex),
  l.transactionHash,
  l.address.toLowerCase() as Hex,
  l.topics,
  l.data.length > MOST_DATA && TOKEN_TOPICS.includes(l.topics[0] as (typeof TOKEN_TOPICS)[number]) ? (l.data.slice(0, MOST_DATA) as Hex) : l.data,
];
