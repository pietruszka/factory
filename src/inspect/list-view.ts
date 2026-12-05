import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import { formatUsd } from '../cost/format.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { RUN_STATUSES, type RunStatus } from '../event-log/schema.js';
import { jsonText } from '../platform/json.js';
import { readTicketSnapshot } from '../run-folder/intake.js';
import { PHASES } from '../run-state/transition.js';
import { costByRun, type RunCostTotals } from '../status/run-facts.js';

const DASH = '\u2013';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_COLUMNS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens'] as const;

type SqlRow = Record<string, SQLOutputValue>;

interface ListRun {
  ticket: string | null;
  flow: string | null;
  status: RunStatus | null;
  summary: string | null;
  cost: string;
  duration: string;
  tokens: string;
  step: string | null;
  next: string | null;
  last_event_at: string | null;
}

export interface ListView {
  schema_version: 1;
  runs: ListRun[];
  active: { count: number; status?: RunStatus | null; step?: string | null; ticket?: string | null };
  week: { count: number; cost: string };
}

export interface ReadListViewOptions {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  nowMs: number;
}

function asText(value: SQLOutputValue | undefined): string | null {
  const parsed = z.string().min(1).safeParse(value);
  return parsed.success ? parsed.data : null;
}

function asNumber(value: SQLOutputValue | undefined): number | null {
  const parsed = z.number().finite().safeParse(value);
  if (parsed.success) return parsed.data;
  const big = z.bigint().safeParse(value);
  return big.success ? Number(big.data) : null;
}

function asStatus(value: SQLOutputValue | undefined): RunStatus | null {
  const parsed = z.enum(RUN_STATUSES).safeParse(asText(value));
  return parsed.success ? parsed.data : null;
}

function isPhase(status: RunStatus): boolean {
  for (const phase of PHASES) {
    if (phase === status) return true;
  }
  return false;
}

function costText(totals: RunCostTotals | undefined): string {
  if (totals === undefined || totals.priced === 0) return DASH;
  const label = totals.reported === totals.priced ? 'reported' : totals.reported === 0 ? 'est.' : 'reported + est.';
  const figure = `${formatUsd(totals.usd)} ${label}`;
  return totals.unpriced > 0 ? `≥ ${figure}` : figure;
}

/** Same words as the private formatter in `src/run-folder/report.ts`. */
function formatDuration(startedAt: string | null, endedAt: string | null): string {
  if (startedAt === null || endedAt === null) return 'not finished (no end time recorded)';
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return 'unknown (the start and end times do not form a duration)';
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return hours > 0 ? `${hours}h ${minutes}m ${rest}s` : minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

function tokenText(row: SqlRow | undefined): string {
  if (row === undefined) return DASH;
  const parts = TOKEN_COLUMNS.map((name) => asNumber(row[name]));
  if (parts.every((part) => part === null)) return DASH;
  let sum = 0;
  for (const part of parts) sum += part ?? 0;
  return String(Math.trunc(sum));
}

function groupByRun(rows: readonly SqlRow[]): Map<string, SqlRow[]> {
  const groups = new Map<string, SqlRow[]>();
  for (const row of rows) {
    const key = asText(row.run_id);
    if (key === null) continue;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [row]);
    else list.push(row);
  }
  return groups;
}

function indexByRun(rows: readonly SqlRow[]): Map<string, SqlRow> {
  const index = new Map<string, SqlRow>();
  for (const row of rows) {
    const key = asText(row.run_id);
    if (key !== null) index.set(key, row);
  }
  return index;
}

/** The step whose latest attempt is not done, else the last done step. Same rule as `currentStep` in `list-runs.ts`. */
function currentStep(stepRows: readonly SqlRow[]): string | null {
  const latest = new Map<string, { attempt: number; status: string }>();
  for (const row of stepRows) {
    const step = asText(row.step);
    const attempt = asNumber(row.attempt);
    const status = asText(row.status);
    if (step === null || attempt === null || status === null) continue;
    const seen = latest.get(step);
    if (seen === undefined || attempt > seen.attempt) latest.set(step, { attempt, status });
  }
  const steps = [...latest];
  return (steps.find(([, step]) => step.status !== 'done') ?? steps.at(-1))?.[0] ?? null;
}

function nextOf(row: SqlRow | undefined): string | null {
  if (row === undefined || !jsonText.safeParse(row.payload_json).success) return null;
  try {
    return readPayload(row, 'run_stop').next;
  } catch {
    return null;
  }
}

function inWeek(lastEventAt: string | null, nowMs: number): boolean {
  if (lastEventAt === null) return false;
  const at = Date.parse(lastEventAt);
  return Number.isFinite(at) && at >= nowMs - WEEK_MS;
}

function mergedCost(rows: readonly RunCostTotals[]): string {
  const totals = { usd: 0, priced: 0, reported: 0, unpriced: 0 };
  for (const row of rows) {
    totals.usd += row.usd;
    totals.priced += row.priced;
    totals.reported += row.reported;
    totals.unpriced += row.unpriced;
  }
  return costText(rows.length === 0 ? undefined : totals);
}

/** The run list page. Own SQL. Does not import `src/inspect/read.ts` and does not call `listRuns`. */
export function readListView({ reader, env, nowMs }: ReadListViewOptions): ListView {
  const runs = reader.query(
    `SELECT r.run_id, r.ticket, r.repo, r.flow, r.status, r.started_at, r.ended_at,
            COALESCE((SELECT MAX(e.started_at) FROM events e WHERE e.run_id = r.run_id), r.started_at) AS last_event_at
       FROM runs r
      ORDER BY last_event_at DESC, r.started_at DESC, r.rowid DESC`,
  );
  const costs = costByRun(reader);
  const steps = groupByRun(reader.query('SELECT run_id, step, attempt, status FROM steps ORDER BY rowid'));
  const tokens = indexByRun(reader.query(
    `SELECT run_id,
            SUM(input_tokens) AS input_tokens,
            SUM(output_tokens) AS output_tokens,
            SUM(cache_read_tokens) AS cache_read_tokens,
            SUM(cache_write_tokens) AS cache_write_tokens,
            SUM(reasoning_tokens) AS reasoning_tokens
       FROM events
      GROUP BY run_id`,
  ));
  const nextByRun = indexByRun(reader.query(
    `SELECT e.run_id, e.payload_json
       FROM events e
       JOIN runs r ON r.run_id = e.run_id
      WHERE e.type = 'run_stop' AND e.status = r.status
      ORDER BY e.id`,
  ));

  const listed: ListRun[] = [];
  const phase: Array<{ status: RunStatus; ticket: string | null; runId: string }> = [];
  const weekTotals: RunCostTotals[] = [];
  let weekCount = 0;
  for (const row of runs) {
    const runId = asText(row.run_id) ?? '';
    const ticket = asText(row.ticket);
    const repo = asText(row.repo);
    const status = asStatus(row.status);
    const lastEventAt = asText(row.last_event_at);
    const snapshot = repo !== null && ticket !== null ? readTicketSnapshot({ env, repo, ticket }) : undefined;
    listed.push({
      ticket,
      flow: asText(row.flow),
      status,
      summary: snapshot?.ticket.summary ?? null,
      cost: costText(costs.get(runId)),
      duration: formatDuration(asText(row.started_at), asText(row.ended_at)),
      tokens: tokenText(tokens.get(runId)),
      step: currentStep(steps.get(runId) ?? []),
      next: nextOf(nextByRun.get(runId)),
      last_event_at: lastEventAt,
    });
    if (status !== null && isPhase(status)) phase.push({ status, ticket, runId });
    if (inWeek(lastEventAt, nowMs)) {
      weekCount += 1;
      const totals = costs.get(runId);
      if (totals !== undefined) weekTotals.push(totals);
    }
  }

  const only = phase.length === 1 ? phase[0] : undefined;
  return {
    schema_version: 1,
    runs: listed,
    active: only === undefined
      ? { count: phase.length }
      : { count: 1, status: only.status, step: currentStep(steps.get(only.runId) ?? []), ticket: only.ticket },
    week: { count: weekCount, cost: mergedCost(weekTotals) },
  };
}
