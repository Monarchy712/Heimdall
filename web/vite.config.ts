import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// `base` is the subpath of a GitHub Pages project site: https://<user>.github.io/heimdall/
export default defineConfig({
  root: fileURLToPath(new URL("./risk", import.meta.url)),
  base: "/heimdall/",
  publicDir: false,
  worker: { format: "es" },
  build: { outDir: fileURLToPath(new URL("../dist/risk", import.meta.url)), emptyOutDir: true, target: "es2022", reportCompressedSize: false },
});
