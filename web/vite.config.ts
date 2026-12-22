import { defineConfig } from "vite";

// `base` is the subpath of a GitHub Pages project site: https://<user>.github.io/heimdall/
export default defineConfig({
  root: new URL("./risk", import.meta.url).pathname,
  base: "/heimdall/",
  publicDir: false,
  worker: { format: "es" },
  build: { outDir: new URL("../dist/risk", import.meta.url).pathname, emptyOutDir: true, target: "es2022", reportCompressedSize: false },
});
