const NON_INTERACTIVE = 'No one can approve this action in a non-interactive session';

/** The first captured line that refuses a tool call, or undefined when neither stream has one. */
export function permissionRefusal(stdout: string, stderr: string): string | undefined {
  for (const line of `${stderr}\n${stdout}`.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.includes('permission required:') || trimmed.includes(NON_INTERACTIVE)) return trimmed;
  }
  return undefined;
}

/** `tool` and `path` are null when the line does not name them. */
export function refusalParts(line: string) {
  const at = line.indexOf(NON_INTERACTIVE);
  let reason = line;
  if (at >= 0) {
    const tail = line.slice(at);
    const period = tail.indexOf('.');
    reason = period === -1 ? tail : tail.slice(0, period + 1);
  }
  const named = /permission required:\s+(\S+)\s+(\S+)/.exec(line);
  return { tool: named?.[1] ?? null, path: named?.[2] ?? null, reason };
}
