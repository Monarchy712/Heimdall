import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** One temporary folder for a whole run of the tests, removed at its end. Many tests make folders, and the disk was filling up. */
export default function setup() {
  const before = process.env.TMPDIR;
  const root = mkdtempSync(join(tmpdir(), "heimdall-tests-"));
  process.env.TMPDIR = root;
  return () => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
}
