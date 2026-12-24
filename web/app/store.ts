import { useLayoutEffect, useState } from "preact/hooks";
import { extend, load, LoadError, recheck, refresh, type Own, type View } from "../../cli/core/load.js";
import { CHAIN } from "../../cli/lib/chains.js";
import { TOKEN_TOPICS, type SlimLog } from "../../cli/lib/slim.js";
import { getJson, parseRoute, PROVIDERS, type Route } from "./site.js";

/** One value that screens can watch. */
export class Cell<T> {
  private watchers = new Set<() => void>();
  constructor(public value: T) {}
  set(v: T) {
    this.value = v;
    for (const w of [...this.watchers]) w();
  }
  watch(f: () => void) {
    this.watchers.add(f);
    return () => void this.watchers.delete(f);
  }
}
export function useCell<T>(c: Cell<T>): T {
  const [, again] = useState(0);
  const { value } = c;
  useLayoutEffect(() => {
    const stop = c.watch(() => again((n) => n + 1));
    // It may have changed after this screen was drawn and before it began to watch.
    if (c.value !== value) again((n) => n + 1);
    return stop;
  }, [c]);
  return value;
}

export const route = new Cell<Route>(parseRoute(location.hash));
addEventListener("hashchange", () => route.set(parseRoute(location.hash)));

export interface Treasury {
  address: string;
  view: View | null;
  progress: { done: number; of: number } | null;
  error: { code: string; text: string } | null;
  busy: boolean;
}
const none: Treasury = { address: "", view: null, progress: null, error: null, busy: false };
export const treasury = new Cell<Treasury>(none);

let run = 0;
/** Load an address, unless it is on screen already. A newer request always wins over a slower older one. */
export async function open(address: string, again = false): Promise<void> {
  const now = treasury.value;
  if (!again && now.address.toLowerCase() === address.toLowerCase() && (now.view || now.busy)) return;
  const mine = ++run;
  const put = (t: Partial<Treasury>) => void (mine === run && treasury.set({ ...treasury.value, ...t }));
  treasury.set({ ...none, address, busy: true });
  const progress = (done: number, of: number) => put({ progress: { done, of } });
  try {
    await load(address, getJson, PROVIDERS, (view) => put({ view }), undefined, progress);
    put({ busy: false, progress: null });
  } catch (e) {
    const text = e instanceof LoadError ? e.message : "Something went wrong on this page, so nothing is shown. Reload it, and use the command line if it happens again.";
    if (!(e instanceof LoadError)) console.error(e);
    put({ busy: false, progress: null, view: null, error: { code: e instanceof LoadError ? e.code : "bug", text } });
  }
}
/** Read the newest events again, without loading the saved history a second time. */
export async function update(): Promise<void> {
  const { view, busy } = treasury.value;
  if (!view || busy) return;
  const mine = ++run;
  const put = (t: Partial<Treasury>) => void (mine === run && treasury.set({ ...treasury.value, ...t }));
  put({ busy: true });
  let next = await refresh(view, PROVIDERS, undefined, (done, of) => put({ progress: { done, of } }));
  // The site has a new history several times a day. A tab that is open since yesterday has to load it (P7-F).
  if (next.stale?.old && mine === run) return open(view.map.holder, true);
  put({ view: next, progress: null });
  if (next.phase === "current") next = await recheck(next, PROVIDERS.views);
  put({ view: next, busy: false });
}
/** Put the events of the holder's own confirmed transaction on screen at once (P5-D3). */
export function addEvents(more: Own): void {
  const { view } = treasury.value;
  if (!view) return;
  // A receipt also holds events of other contracts, such as Zama's executor. The history is made of these two kinds only.
  const logs = more.logs.filter((l) => l[4].toLowerCase() === CHAIN.acl.toLowerCase() || TOKEN_TOPICS.includes(l[5][0]!));
  let next: View;
  try {
    next = extend(view, { logs, block: more.block, timestamp: more.timestamp });
  } catch (e) {
    // These events do not fit to what this page has read before, so something is missing here: read it again.
    console.warn(e);
    return void update();
  }
  treasury.set({ ...treasury.value, view: next });
}
