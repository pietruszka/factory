import type { SQLOutputValue } from 'node:sqlite';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { WAITS } from '../run-state/stopped-ms.js';

export interface OverheadSummary {
  total_ms: number;
  orchestrator_ms: number;
  startup_ms: number;
  model_ms: number;
  gate_ms: number;
  operator_ms: number;
  nfr18: 'within' | 'over';
}

const ORCHESTRATOR_LIMIT_MS = 30_000;
const STARTUP_LIMIT_MS = 20_000;

function asText(value: SQLOutputValue | undefined): string | undefined {
  return jsonText.safeParse(value).data;
}

function epoch(value: SQLOutputValue | undefined): number | undefined {
  const text = asText(value);
  if (text === undefined) return undefined;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** A missing end, or an end before the start, adds nothing. */
function span(start: SQLOutputValue | undefined, end: SQLOutputValue | undefined): number {
  const from = epoch(start);
  const to = epoch(end);
  if (from === undefined || to === undefined || to < from) return 0;
  return to - from;
}

function operatorMs(reader: EventLogReadOnly, runId: string, endedAt: number): number {
  let total = 0;
  let waitingAt: number | undefined;
  for (const row of reader.query(
    'SELECT started_at, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id',
    runId,
    'run_status',
  )) {
    const at = epoch(row.started_at);
    if (at === undefined) continue;
    if (waitingAt !== undefined) {
      if (at >= waitingAt) total += at - waitingAt;
      waitingAt = undefined;
    }
    if (WAITS.includes(readPayload(row, 'run_status').to)) waitingAt = at;
  }
  if (waitingAt !== undefined && endedAt >= waitingAt) total += endedAt - waitingAt;
  return total;
}

/** Wall time minus model steps, gates and operator wait. Startup is tagged preflight plus worktree creation. */
export function overheadSummary(reader: EventLogReadOnly, runId: string): OverheadSummary {
  const run = reader.query('SELECT started_at, ended_at FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) {
    throw new FactoryError({
      code: 'run_not_found',
      message: `There is no run ${runId} in the event log.`,
      where: runId,
      next: 'Pass the run_id of a run that was recorded in the event log.',
      exitCode: 2,
    });
  }
  if (asText(run.ended_at) === undefined) {
    throw new FactoryError({
      code: 'run_not_ended',
      message: `Run ${runId} has no ended_at, so overhead cannot be measured.`,
      where: `runs.ended_at (${runId})`,
      next: 'Measure a run after it has ended.',
      exitCode: 2,
    });
  }
  const endedAt = epoch(run.ended_at) ?? 0;
  const total_ms = span(run.started_at, run.ended_at);
  let model_ms = 0;
  for (const row of reader.query('SELECT started_at, ended_at FROM steps WHERE run_id = ?', runId)) {
    model_ms += span(row.started_at, row.ended_at);
  }
  let gate_ms = 0;
  let startup_ms = 0;
  for (const row of reader.query(
    'SELECT type, purpose, started_at, ended_at FROM events WHERE run_id = ? AND type IN (?, ?, ?)',
    runId,
    'gate',
    'preflight',
    'worktree_created',
  )) {
    const duration = span(row.started_at, row.ended_at);
    if (row.type === 'gate') gate_ms += duration;
    if (row.purpose === 'orchestrator' && (row.type === 'preflight' || row.type === 'worktree_created')) startup_ms += duration;
  }
  const operator_ms = operatorMs(reader, runId, endedAt);
  const orchestrator_ms = total_ms - model_ms - gate_ms - operator_ms;
  const nfr18: OverheadSummary['nfr18'] =
    orchestrator_ms <= ORCHESTRATOR_LIMIT_MS && orchestrator_ms * 20 <= total_ms && startup_ms <= STARTUP_LIMIT_MS ? 'within' : 'over';
  return { total_ms, orchestrator_ms, startup_ms, model_ms, gate_ms, operator_ms, nfr18 };
}
