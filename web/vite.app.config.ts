import { defineConfig } from "vite";

// Every path is relative, so the site works under any repository name (GitHub Pages paths are case-sensitive, P5-B4).
export default defineConfig({
  root: new URL("./app", import.meta.url).pathname,
  base: "./",
  publicDir: false,
  worker: { format: "es" },
  build: { outDir: new URL("../dist/site", import.meta.url).pathname, emptyOutDir: true, target: "es2022", reportCompressedSize: false },
});
