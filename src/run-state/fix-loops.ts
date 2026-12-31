import type { SQLOutputValue } from 'node:sqlite';

import { readTolerantPayload } from '../event-log/payloads.js';

/**
 * The `loop` events of kind `fix` or of kind `verify_fail`, whichever has more, added up over the plan parts: the cap is
 * per kind and per part. A payload that does not parse is skipped.
 */
export function countFixLoops(rows: readonly { payload_json?: SQLOutputValue }[]): number {
  const parts = new Map<number | undefined, { fix: number; verify_fail: number }>();
  for (const row of rows) {
    const loop = readTolerantPayload(row, 'loop');
    if (loop?.kind !== 'fix' && loop?.kind !== 'verify_fail') continue;
    const counts = parts.get(loop.part) ?? { fix: 0, verify_fail: 0 };
    counts[loop.kind] += 1;
    parts.set(loop.part, counts);
  }
  return [...parts.values()].reduce((sum, { fix, verify_fail }) => sum + Math.max(fix, verify_fail), 0);
}
