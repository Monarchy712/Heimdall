import { defineConfig } from "vitest/config";

// Some tests read the whole saved history, which takes seconds on a busy computer.
export default defineConfig({ test: { include: ["cli/test/**/*.test.ts"], testTimeout: 30_000, globalSetup: "cli/test/temp.ts" } });
