import { TOPIC } from "./abi.js";
import { OurWords } from "./errors.js";
import type { Hex, LogFilter, RawLog } from "./rpc.js";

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

/**
 * The answer to one question about events, if every event in it was asked for. An event with an older block number would
 * count as confirmed by two providers, and one in the place of a saved event would push that one out (P6-C4).
 */
export function onlyAsked(logs: RawLog[], f: LogFilter, from: bigint | number, to: bigint | number): RawLog[] {
  const has = (want: Hex | Hex[], x: string | undefined) => [want].flat().some((w) => w.toLowerCase() === x?.toLowerCase());
  const [a, b] = [Number(from), Number(to)];
  const strange = (l: RawLog) => !(Number(l.blockNumber) >= a && Number(l.blockNumber) <= b) || (!!f.address && !has(f.address, l.address)) || f.topics.some((t, i) => t !== null && !has(t, l.topics[i]));
  if (logs.some(strange)) throw new OurWords("it returned events that nobody asked for");
  return logs;
}
