import { isRateLimit, messageOf } from "./errors.js";

export interface Patience {
  waitMs?: number;
  tries?: number;
}
/** A rate limit is not an answer: wait, twice as long each time, and ask again. Every other error is thrown at once. */
export async function patient<T>(f: () => Promise<T>, { waitMs = 1_000, tries = 6 }: Patience = {}, alsoRetry: (message: string) => boolean = () => false): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const m = messageOf(e);
      if (i >= tries || !(isRateLimit(m) || alsoRetry(m))) throw e;
      await new Promise((r) => setTimeout(r, waitMs * 2 ** i * (1 + Math.random() / 2)));
    }
  }
}
