// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/log.ts
import { redact } from "./env.js";
import { messageOf } from "./errors.js";

/** JSON-lines logging to stderr (CLAUDE.md conventions). Values are redacted. */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ t: new Date().toISOString(), event, ...fields }, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  process.stderr.write(redact(line) + "\n");
}

export const errorMessage = (e: unknown): string => redact(messageOf(e));
