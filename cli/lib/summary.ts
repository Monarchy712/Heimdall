/**
 * One plain-English conclusion line at the end of a command (pattern from Janus, MIT). It goes to stderr and only when
 * stderr is a terminal, so pipes, CI and tests see the JSON output unchanged.
 */
export interface Stream {
  isTTY?: boolean;
  write(s: string): unknown;
}

export function conclude(line: string, stream: Stream = process.stderr): void {
  if (stream.isTTY) stream.write(line + "\n");
}

export const OK = "✔";
export const NO = "✘";
