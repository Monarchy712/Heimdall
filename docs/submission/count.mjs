// node docs/submission/count.mjs: the spoken words of the video, and the characters of every post, as X counts them.
import { existsSync, readFileSync } from "node:fs";
const here = new URL("./", import.meta.url);
const read = (f) => readFileSync(new URL(f, here), "utf8");
let bad = 0;
const line = (ok, text) => (console.log(`${ok ? "ok  " : "BAD "} ${text}`), (bad += ok ? 0 : 1));

// DEMO.md: the last column of the script's table
const rows = read("DEMO.md").split("\n").filter((l) => /^\| \d:\d\d \|/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
const count = (t) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const at = (t) => Number(t.split(":")[0]) * 60 + Number(t.split(":")[1]);
rows.forEach(([time, , , say], i) => {
  const until = rows[i + 1]?.[0];
  if (until && say) line((count(say) / (at(until) - at(time))) * 60 <= 190, `${time}  ${String(count(say)).padStart(3)} words in ${at(until) - at(time)} s`);
});
const words = rows.reduce((a, r) => a + count(r[3]), 0);
line(words <= 400, `video: ${words} spoken words, at most 400`);
line(at(rows.at(-1)[0]) <= 170, `video: ends at ${rows.at(-1)[0]}, at most 2:50`);

// X_THREAD.md: every fenced block is one post. X counts a link as 23 characters, and most emoji and CJK letters as 2.
const thread = read("X_THREAD.md");
for (const [, name, post] of thread.matchAll(/^## (.+)\n(?:(?!^## )[\s\S])*?```text\n([\s\S]*?)\n```/gm)) {
  const n = [...post.replace(/https?:\/\/\S+/g, "x".repeat(23))].reduce((a, c) => a + (/[\u0000-\u10ff\u2000-\u200d\u2010-\u201f\u2032-\u2037]/u.test(c) ? 1 : 2), 0);
  const numbers = post.replace(/https?:\/\/\S+/g, "").match(/\d[\d,.]*%?/g) ?? [];
  line(n <= 280, `${name}: ${n} characters${numbers.length ? `, numbers: ${numbers.join(" ")}` : ""}`);
}
for (const [, f] of thread.matchAll(/`(images\/[^`]+)`/g)) line(existsSync(new URL(f, here)), f);
process.exit(bad ? 1 : 0);
