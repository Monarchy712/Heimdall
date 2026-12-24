// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/log.ts
import { redact } from "./env.js";
import { messageOf } from "./errors.js";

/** JSON-lines logging to stderr (CLAUDE.md conventions). Values are redacted. */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ t: new Date().toISOString(), event, ...fields }, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  // GitHub also takes "##[error]..." for a command, anywhere in a line, and the text can come from a provider.
  process.stderr.write(redact(line).replaceAll("##[", "## [") + "\n");
}

export const errorMessage = (e: unknown): string => redact(messageOf(e));
