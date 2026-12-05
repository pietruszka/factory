import type { SQLOutputValue } from 'node:sqlite';

import { readPayload } from '../event-log/payloads.js';

/** Counts `loop` events whose kind is `fix`. A payload that does not parse is skipped. */
export function countFixLoops(rows: readonly { payload_json?: SQLOutputValue }[]): number {
  let count = 0;
  for (const row of rows) {
    try {
      if (readPayload(row, 'loop').kind === 'fix') count += 1;
    } catch {
      // A payload readPayload rejects is not a fix loop and does not fail the list.
    }
  }
  return count;
}
