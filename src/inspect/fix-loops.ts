import type { SQLOutputValue } from 'node:sqlite';

import { readPayload } from '../event-log/payloads.js';

// shortcut: count sums fix and verify_fail; the shown cap is still per kind, so the sum can pass the cap. Split the counts when the chip must stay at or under the cap.
/** Counts `loop` events whose kind is `fix` or `verify_fail`. A payload that does not parse is skipped. */
export function countFixLoops(rows: readonly { payload_json?: SQLOutputValue }[]): number {
  let count = 0;
  for (const row of rows) {
    try {
      const kind = readPayload(row, 'loop').kind;
      if (kind === 'fix' || kind === 'verify_fail') count += 1;
    } catch {
      // A payload readPayload rejects is not a fix loop and does not fail the list.
    }
  }
  return count;
}
