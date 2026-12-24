import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const out = fileURLToPath(new URL("../dist/site", import.meta.url));
/** Zama's prebuilt files contain comlink, which npm does not list. Its header names the licence and the owner. The text is the unchanged one of Apache-2.0. */
const comlink = {
  name: "licence-of-comlink",
  closeBundle: () => appendFileSync(`${out}/licenses.md`, `\n## comlink - inside @fhevm/sdk (Apache-2.0)\n\nCopyright 2019 Google LLC\n\n${readFileSync(fileURLToPath(new URL("../node_modules/typescript/LICENSE.txt", import.meta.url)), "utf8").trim()}\n`),
};
// Every path is relative, so the site works under any repository name (GitHub Pages paths are case-sensitive, P5-B4).
export default defineConfig({
  root: fileURLToPath(new URL("./app", import.meta.url)),
  base: "./",
  publicDir: false,
  plugins: [comlink],
  worker: { format: "es" },
  // The licences of the packages in the page ask that their text comes with it. `site check` looks for this file.
  build: { license: { fileName: "licenses.md" }, outDir: out, emptyOutDir: true, target: "es2022", reportCompressedSize: false },
});
