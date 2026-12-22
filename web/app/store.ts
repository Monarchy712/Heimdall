import { useEffect, useState } from "preact/hooks";
import { load, LoadError, recheck, refresh, result, type View } from "../../cli/core/load.js";
import type { SlimLog } from "../../cli/lib/slim.js";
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
  useEffect(() => c.watch(() => again((n) => n + 1)), [c]);
  return c.value;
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
  put({ view: next, progress: null });
  if (next.phase === "current") next = await recheck(next, PROVIDERS.views);
  put({ view: next, busy: false });
}
/** Put the events of the holder's own confirmed transaction on screen at once (P5-D3). */
export function addEvents(extra: { logs: SlimLog[]; block: number; timestamp: number }): View | null {
  const { view } = treasury.value;
  if (!view) return null;
  const next: View = { ...view, ...result(view.saved, view.fresh, extra) };
  treasury.set({ ...treasury.value, view: next });
  return next;
}
