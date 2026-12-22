import { useEffect } from "preact/hooks";
import { firstAnswer } from "../../cli/core/send.js";
import { utc } from "./parts.js";
import { PROVIDERS } from "./site.js";
import { Cell, useCell } from "./store.js";

/** Events carry no time, so a date comes from the block itself. Asked once for each block, many in one request. */
const times = new Cell<ReadonlyMap<number, number | null>>(new Map());
const asked = new Map<number, Promise<number>>();
export function timeOf(block: number): Promise<number> {
  let t = asked.get(block);
  if (!t) {
    asked.set(block, (t = firstAnswer(PROVIDERS.views, async (rpc) => Number((await rpc.getBlockHeader(BigInt(block))).timestamp))));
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
