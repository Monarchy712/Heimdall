import { redact } from "./env.js";
import { printable } from "./errors.js";

/**
 * A line that GitHub shows on the page of a run. Everybody can read it without a sign-in, unlike the log, so it holds no
 * address of any server. The text can come from a provider: on one line, and escaped, it cannot give GitHub a command.
 * https://docs.github.com/actions/reference/workflows-and-actions/workflow-commands
 */
export function annotation(kind: "error" | "warning", title: string, message: string): string {
  const plain = (s: string) => printable(redact(s).replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, "<address>"), 1_500).replace(/%/g, "%25");
  return `::${kind} title=${plain(title).replace(/:/g, "%3A").replace(/,/g, "%2C")}::${plain(message)}\n`;
}

/** Tests also run on GitHub. What they provoke on purpose must not look like a failure of the run. */
export const onGithub = (env: NodeJS.ProcessEnv = process.env): boolean => env.GITHUB_ACTIONS === "true" && !env.VITEST;
