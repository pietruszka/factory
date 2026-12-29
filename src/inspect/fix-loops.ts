import type { SQLOutputValue } from 'node:sqlite';

import { readPayload } from '../event-log/payloads.js';

/** The `loop` events of kind `fix` or of kind `verify_fail`, whichever has more: the cap is per kind. A payload that does not parse is skipped. */
export function countFixLoops(rows: readonly { payload_json?: SQLOutputValue }[]): number {
  const counts = { fix: 0, verify_fail: 0 };
  for (const row of rows) {
    try {
      const kind = readPayload(row, 'loop').kind;
      if (kind === 'fix' || kind === 'verify_fail') counts[kind] += 1;
    } catch {
      // A payload readPayload rejects is not a fix loop and does not fail the list.
    }
  }
  return Math.max(counts.fix, counts.verify_fail);
}
