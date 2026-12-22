// One-off: the P1 scan (RPC 1) stored windows without the emitter. Convert them so they can serve as an independent copy.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { CHAIN } from "../lib/chains.js";
let n = 0;
for (const f of readdirSync(".cache/acl-97")) {
  const m = /^(\d+)-(\d+)\.json\.gz$/.exec(f);
  if (!m || Number(m[2]) - Number(m[1]) !== 9_999) continue; // the last window was partial
  const old = JSON.parse(gunzipSync(readFileSync(`.cache/acl-97/${f}`)).toString("utf8")) as [number, number, number, string, string[], string][];
  writeFileSync(`.cache/rpc1/acl-${m[1]}-${m[2]}.json.gz`, gzipSync(JSON.stringify(old.map(([b, t, l, h, topics, data]) => [b, t, l, h, CHAIN.acl.toLowerCase(), topics, data]))));
  n++;
}
console.log(`${n} windows converted`);
