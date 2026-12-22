import { defineConfig } from "vitest/config";

// Browser tests of the built page, once in Chrome and once in Firefox. `npm run test:web` builds the page first.
const project = (name: "chrome" | "firefox") => ({ test: { name, env: { BROWSER: name }, include: ["web/test/**/*.web.ts"], testTimeout: 40_000, hookTimeout: 40_000 } });
export default defineConfig({ test: { projects: [project("chrome"), project("firefox")], maxWorkers: 4 } });
