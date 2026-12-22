// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/log.ts
import { redact } from "./env.js";

/** JSON-lines logging to stderr (CLAUDE.md conventions). Values are redacted. */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ t: new Date().toISOString(), event, ...fields }, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  process.stderr.write(redact(line) + "\n");
}

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object") {
    const o = e as { details?: unknown; shortMessage?: unknown; message?: unknown; status?: unknown };
    const parts = [o.shortMessage, o.details, o.status !== undefined ? `status ${String(o.status)}` : undefined]
      .filter((x) => typeof x === "string" || typeof x === "number")
      .map(String);
    if (parts.length) return redact(parts.join(" | "));
    if (typeof o.message === "string") return redact(o.message);
  }
  return redact(String(e));
}
