import { useEffect } from "preact/hooks";
import { twoAgree } from "../../cli/core/send.js";
import { utc } from "./parts.js";
import { PROVIDERS, SECOND } from "./site.js";
import { Cell, useCell } from "./store.js";

/** Events carry no time, so a date comes from the block itself, and only if two providers give the same one (P6-C4). Asked once for each block, many in one request. */
const times = new Cell<ReadonlyMap<number, number | null>>(new Map());
const TIMES = [...PROVIDERS.views, ...SECOND].filter((p, i, all) => all.findIndex((x) => x.name === p.name) === i);
const asked = new Map<number, Promise<number>>();
export function timeOf(block: number): Promise<number> {
  let t = asked.get(block);
  if (!t) {
    asked.set(block, (t = twoAgree(TIMES, async (rpc) => Number((await rpc.getBlockHeader(BigInt(block))).timestamp))));
    const put = (v: number | null) => times.set(new Map(times.value).set(block, v));
    t.then(put, () => (asked.delete(block), put(null)));
  }
  return t;
}
export function When({ block, link = false }: { block: number; link?: boolean }) {
  const t = useCell(times).get(block);
  useEffect(() => void timeOf(block).catch(() => {}), [block]);
  const at = `block ${block.toLocaleString("en-US")}`;
  return t ? <time dateTime={new Date(t * 1000).toISOString()} title={at}>{utc(t)}</time> : <span title={link ? at : undefined}>{at}</span>;
}
