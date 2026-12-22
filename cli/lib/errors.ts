/** The person using the tool has to change something: exit code 1. */
export class UsageError extends Error {}

/** What went wrong at an RPC provider, from the text of its error. No Node import: the web app uses this too. */
export function messageOf(e: unknown): string {
  if (e && typeof e === "object") {
    const o = e as { details?: unknown; shortMessage?: unknown; message?: unknown; status?: unknown };
    const parts = [o.shortMessage, o.details, o.status !== undefined ? `status ${String(o.status)}` : undefined]
      .filter((x) => typeof x === "string" || typeof x === "number")
      .map(String);
    if (parts.length) return parts.join(" | ");
    if (typeof o.message === "string") return o.message;
  }
  return String(e);
}

/** Our own words about a provider, which a page may show. */
export class OurWords extends Error {}
/** What went wrong, for a person. A provider's own text is never shown: it could say anything, next to a wallet's button (P6-C4). */
export function plainly(e: unknown): string {
  if (e instanceof OurWords) return e.message;
  const m = messageOf(e);
  const used = /no free requests left for \d+ minutes/.exec(m)?.[0];
  if (used) return `it has ${used}`;
  if (isRateLimit(m)) return "it is too busy";
  if (isMissingHistory(m)) return "it does not have these blocks right now";
  return /fetch|network|load failed|HTTP request failed|timed? ?out/i.test(m) ? "it did not answer" : "it answered with an error";
}
/** Text of others on one line, without characters that nobody sees or that turn letters around. */
export const printable = (s: string, most = 200): string => s.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, most);

/** Errors that must never be retried. */
export function isFatal(msg: string): boolean {
  // PublicNode recommends a personal token in its message about too many questions, too. That one passes by itself.
  return /no free requests left/i.test(msg) || (/personal token/i.test(msg) && !isRateLimit(msg));
}

/**
 * The node that answered does not hold this history. Our endpoint has spells of this and then recovers, so it is
 * retried with backoff like any transient error, and never treated as "no logs" or as a range error (ADR-003).
 */
export function isMissingHistory(msg: string): boolean {
  return /pruned|missing trie node|history unavailable|header not found/i.test(msg);
}

const RATE_LIMIT = /rate.?limit|too many requests|\b429\b|capacity|throttl/i;
const RANGE_ERR =
  /block range|range|too many|exceed|limit|response size|result window|more than|too large|query timeout|10000|max.*results/i;

export function isRateLimit(msg: string): boolean {
  return RATE_LIMIT.test(msg);
}
export function isRangeError(msg: string): boolean {
  return !RATE_LIMIT.test(msg) && !isMissingHistory(msg) && RANGE_ERR.test(msg);
}
