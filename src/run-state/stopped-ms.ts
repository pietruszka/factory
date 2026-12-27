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

/** Statuses in which a run waits for a person's approval. */
export const WAITS = ['awaiting_approval', 'awaiting_mockup_approval'];

/** Milliseconds spent waiting for a person's approval of a plan or a mockup: each wait until the next other status, or until `now` when still waiting. */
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
    if (waitingAt !== undefined && !WAITS.includes(to)) {
      total += at - waitingAt;
      waitingAt = undefined;
    }
    if (WAITS.includes(to)) waitingAt ??= at;
  }
  return waitingAt === undefined ? total : total + now - waitingAt;
}
