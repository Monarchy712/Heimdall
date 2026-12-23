import { KEEP_EXPOSED } from "../../cli/core/fix.js";
import { NOBODY } from "../../cli/core/practice.js";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { getAddress } from "viem";
import type { View } from "../../cli/core/load.js";
import { EXPLORER } from "./site.js";

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const utc = (seconds: number) => `${new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
export function ago(seconds: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now / 1000 - seconds) / 60));
  return m < 1 ? "less than a minute ago" : m < 120 ? `${plural(m, "minute")} ago` : m < 2_880 ? `${plural(Math.round(m / 60), "hour")} ago` : `${plural(Math.round(m / 1440), "day")} ago`;
}

export function Copy({ text, what }: { text: string; what: string }) {
  const [done, set] = useState<"" | "Copied" | "Copy failed">("");
  const copy = async () => {
    set(await navigator.clipboard.writeText(text).then(() => "Copied" as const, () => "Copy failed" as const));
    setTimeout(() => set(""), 1_500);
  };
  return (
    <button type="button" class="copy" onClick={copy} aria-label={`Copy ${what}`}>
      <span aria-live="polite">{done || "Copy"}</span>
    </button>
  );
}

const LABEL = { "seeded demo": "planted demo account", "our own test wallet": "our own test wallet", "our own contract": "our own contract" } as const;
/** An address, always with the whole of it one step away. Names come only from this project's own list. */
export function Address({ a, view, full = false, copy = true }: { a: string; view?: View | null; full?: boolean; copy?: boolean }) {
  const label = view?.saved.file?.labels[a.toLowerCase() as `0x${string}`];
  const whole = getAddress(a);
  return (
    <span class="address">
      <a class="mono" href={`${EXPLORER}/address/${whole}`} target="_blank" rel="noopener noreferrer" title={whole} aria-label={`${whole}, opens the block explorer`}>
        {full ? whole : short(whole)}
      </a>
      {label && <span class="tag">{/^[A-Z0-9_]+$/.test(label.name) ? label.name.replaceAll("_", " ").toLowerCase() : label.name} · {LABEL[label.note]}</span>}
      {whole === NOBODY && <span class="tag">practice address, nobody has its key</span>}
      {copy && <Copy text={whole} what={`address ${short(whole)}`} />}
    </span>
  );
}
/** A symbol is only text that a contract chose, so its address is always next to it (P5-C6). */
export function Token({ address, symbol, view }: { address: string; symbol: string; view?: View | null }) {
  return (
    <span class="token">
      {/* where two tokens have one name, the sentences say "T at 0x…". Here the address comes anyway */}
      <b>{symbol.startsWith("0x") ? "Token without a name" : symbol.split(" at 0x")[0]}</b> <TokenAddress address={address} view={view} />
    </span>
  );
}
export function TokenAddress({ address, view }: { address: string; view?: View | null }) {
  const list = view?.check?.registry;
  return (
    <>
      <Address a={address} copy={false} />
      {list && <span class="tag">{list.includes(address.toLowerCase() as `0x${string}`) ? "in Zama's token list" : "not in Zama's token list"}</span>}
    </>
  );
}
export const Tx = ({ hash, children }: { hash: string; children?: ComponentChildren }) => (
  <a class="mono" href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noopener noreferrer" title={hash}>
    {children ?? short(hash)}
    <span class="hidden"> (transaction, opens the block explorer)</span>
  </a>
);

const MARK = { info: "i", warn: "!", bad: "×", good: "✓" } as const;
const WORD = { info: "Note", warn: "Careful", bad: "Problem", good: "Done" } as const;
/** The word and the mark carry the meaning. The colour only repeats it. */
export function Notice({ kind, title, children, live = false }: { kind: keyof typeof MARK; title?: string; children?: ComponentChildren; live?: boolean }) {
  return (
    <div class={`notice ${kind}`} role={live ? (kind === "bad" ? "alert" : "status") : undefined}>
      <span class="mark" aria-hidden="true">
        {MARK[kind]}
      </span>
      <div>
        {title ? (
          <p class="notice-title">
            <span class="hidden">{WORD[kind]}: </span>
            {title}
          </p>
        ) : (
          <span class="hidden">{WORD[kind]}: </span>
        )}
        {children}
      </div>
    </div>
  );
}
/** At the top of every screen about SHOWCASE, also behind a direct link (P6-A5). */
export function DemoLine({ holder }: { holder: string }) {
  if (!KEEP_EXPOSED.some((a) => a === holder.toLowerCase())) return null;
  return (
    <p class="demo" role="note" data-testid="demo">
      <b>This is a demo treasury.</b> We planted every problem in it ourselves, to show what Heimdall finds. It is no real company.
    </p>
  );
}
/** An amount that stays encrypted looks like a blacked-out line in a bank statement. */
export const Hidden = () => <span class="redacted">encrypted</span>;
export const Spinner = ({ children }: { children: ComponentChildren }) => (
  <p class="working" role="status">
    <span class="dot" aria-hidden="true" />
    {children}
  </p>
);
