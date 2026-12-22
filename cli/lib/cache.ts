// Adapted from Janus (MIT), https://github.com/Monarchy712/Janus, cli/lib/cache.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WindowCache } from "./parallel.js";
import type { RawLog } from "./rpc.js";

/** Resumable on-disk cache of eth_getLogs windows: <dir>/<from>-<to>.json (dir is gitignored .cache/). */
export function fsWindowCache(dir: string): WindowCache {
  mkdirSync(dir, { recursive: true });
  return {
    get(from, to) {
      const p = join(dir, `${from}-${to}.json`);
      return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as RawLog[]) : undefined;
    },
    put(from, to, logs) {
      writeFileSync(join(dir, `${from}-${to}.json`), JSON.stringify(logs));
    },
  };
}
