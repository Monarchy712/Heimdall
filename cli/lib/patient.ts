import { isRateLimit, messageOf } from "./errors.js";

export interface Patience {
  waitMs?: number;
  tries?: number;
  /** ask again after exactly `waitMs`, so that questions which were refused together go out together */
  together?: boolean;
}
/** A rate limit is not an answer: wait, twice as long each time, and ask again. Every other error is thrown at once. */
export async function patient<T>(f: () => Promise<T>, { waitMs = 1_000, tries = 6, together = false }: Patience = {}, alsoRetry: (message: string) => boolean = () => false): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const m = messageOf(e);
      if (i >= tries || !(isRateLimit(m) || alsoRetry(m))) throw e;
      await new Promise((r) => setTimeout(r, waitMs * 2 ** i * (together ? 1 : 1 + Math.random() / 2)));
    }
  }
}
