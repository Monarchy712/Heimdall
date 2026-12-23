import { defineConfig } from "vitest/config";

// Some tests read the whole saved history or thousands of random ones. The limit is for a test that hangs, not for a slow
// computer: on battery, 4,000 random histories took 31 s here (23 Dec 2026). The data job runs these tests as well.
export default defineConfig({ test: { include: ["cli/test/**/*.test.ts"], testTimeout: 120_000, globalSetup: "cli/test/temp.ts" } });
