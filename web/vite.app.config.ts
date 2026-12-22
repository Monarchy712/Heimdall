import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Every path is relative, so the site works under any repository name (GitHub Pages paths are case-sensitive, P5-B4).
export default defineConfig({
  root: fileURLToPath(new URL("./app", import.meta.url)),
  base: "./",
  publicDir: false,
  worker: { format: "es" },
  // The licences of the packages in the page ask that their text comes with it. `site check` looks for this file.
  build: { license: { fileName: "licenses.md" }, outDir: fileURLToPath(new URL("../dist/site", import.meta.url)), emptyOutDir: true, target: "es2022", reportCompressedSize: false },
});
