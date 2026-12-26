import type { SQLOutputValue } from 'node:sqlite';

import { readPayload } from '../event-log/payloads.js';
import { ALL_PHASES } from '../event-log/schema.js';

/** Milliseconds spent stopped: each non-phase `run_status` until the next phase, or until `now` when still stopped. */
export function stoppedMs(
  rows: readonly { started_at?: SQLOutputValue; payload_json?: SQLOutputValue }[],
  now: number,
): number {
  let total = 0;
  let stoppedAt: number | undefined;
  for (const row of rows) {
    const at = Date.parse(String(row.started_at));
    if (!Number.isFinite(at)) continue;
    const { to } = readPayload(row, 'run_status');
    if (ALL_PHASES.some((phase) => phase === to)) {
      if (stoppedAt !== undefined) total += at - stoppedAt;
      stoppedAt = undefined;
    } else {
      stoppedAt ??= at;
    }
  }
  return stoppedAt === undefined ? total : total + now - stoppedAt;
}

/** Milliseconds spent in `awaiting_approval`: each wait until the next other status, or until `now` when still waiting. */
export function approvalWaitMs(
  rows: readonly { started_at?: SQLOutputValue; payload_json?: SQLOutputValue }[],
  now: number,
): number {
  let total = 0;
  let waitingAt: number | undefined;
  for (const row of rows) {
    const at = Date.parse(String(row.started_at));
    if (!Number.isFinite(at)) continue;
    const { to } = readPayload(row, 'run_status');
    if (waitingAt !== undefined && to !== 'awaiting_approval') {
      total += at - waitingAt;
      waitingAt = undefined;
    }
    if (to === 'awaiting_approval') waitingAt ??= at;
  }
  return waitingAt === undefined ? total : total + now - waitingAt;
}
