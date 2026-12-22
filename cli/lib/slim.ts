import { TOPIC } from "./abi.js";
import type { Hex, RawLog } from "./rpc.js";

/** A raw log without redundant fields: [block, tx index, log index, tx hash, emitter, topics, data]. */
export type SlimLog = [block: number, tx: number, log: number, hash: Hex, emitter: Hex, topics: Hex[], data: Hex];
export const slim = (l: RawLog): SlimLog => [
  Number(l.blockNumber),
  Number(l.transactionIndex),
  Number(l.logIndex),
  l.transactionHash,
  l.address.toLowerCase() as Hex,
  l.topics,
  l.data,
];

/** Every event of a confidential token that Heimdall reads. */
export const TOKEN_TOPICS = [TOPIC.TRANSFER_V1, TOPIC.TRANSFER_V2, TOPIC.OPERATOR_V1, TOPIC.OPERATOR_V2, TOPIC.OBSERVER_SET];
