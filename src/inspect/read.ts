import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import { formatUsd } from '../cost/format.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { isKnownEventType, readPayload } from '../event-log/payloads.js';
import { isJsonRecord, isJsonValue, jsonText, type JsonValue } from '../platform/json.js';
import { laneOf, type Lane } from './lanes.js';
import type { ProcessTable } from '../ports/process-table.js';
import { PHASES } from '../run-state/transition.js';
import { costByRun, hasLiveProcess, type RunCostTotals } from '../status/run-facts.js';

const NO_COST = '\u2013';
const text = z.string().min(1);
const nullableText = text.nullable();

type SqlRow = Record<string, SQLOutputValue>;

interface RunSummary {
  run_id: string | null;
  ticket: string | null;
  repo: string | null;
  flow: string | null;
  status: string | null;
  last_event_at: string | null;
  cost: string;
  stale: boolean;
}

interface StepJson {
  step: string | null;
  attempt: number | null;
  role: string | null;
  status: string | null;
  started_at: string | null;
  ended_at: string | null;
}

interface ProcessJson {
  pid: number | null;
  command: string | null;
  step: string | null;
  started_at: string | null;
  ended_at: string | null;
}

interface ApprovalJson {
  plan_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
}

interface OutcomeJson {
  outcome: string | null;
  reason: string | null;
  recorded_at: string | null;
}

interface EventJson {
  id: number | null;
  type: string | null;
  step: string | null;
  role: string | null;
  started_at: string | null;
  payload: JsonValue;
}

type LaneRow =
  | { source: 'event'; id: number | null; lane: Lane | null }
  | { source: 'step'; step: string | null; attempt: number | null; lane: Lane | null };

interface RunDetail extends RunSummary {
  steps: StepJson[];
  processes: ProcessJson[];
  approvals: ApprovalJson[];
  outcomes: OutcomeJson[];
  gaps: string[];
  lanes: LaneRow[];
}

const LIST_SQL = `SELECT r.run_id, r.ticket, r.repo, r.flow, r.status,
            COALESCE((SELECT MAX(e.started_at) FROM events e WHERE e.run_id = r.run_id), r.started_at) AS last_event_at
       FROM runs r`;

function cell(value: SQLOutputValue | undefined, gap: string, gaps: string[]): string | null {
  const parsed = text.safeParse(value);
  if (parsed.success) return parsed.data;
  gaps.push(gap);
  return null;
}

function nullableCell(value: SQLOutputValue | undefined): string | null {
  const parsed = nullableText.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function wholeNumber(value: SQLOutputValue | undefined): number | null {
  const parsed = z.number().safeParse(value);
  if (parsed.success) return parsed.data;
  const big = z.bigint().safeParse(value);
  return big.success ? Number(big.data) : null;
}

function isPhase(status: string): boolean {
  // SAFETY: PHASES is a tuple of status strings, and the cast only lets includes test membership.
  return (PHASES as readonly string[]).includes(status);
}

function costText(totals: RunCostTotals | undefined): string {
  if (totals === undefined || totals.priced === 0) return NO_COST;
  const label = totals.reported === totals.priced ? 'reported' : totals.reported === 0 ? 'est.' : 'reported + est.';
  const figure = `${formatUsd(totals.usd)} ${label}`;
  return totals.unpriced > 0 ? `≥ ${figure}` : figure;
}

function groupByRun(rows: readonly SqlRow[]): Map<string, SqlRow[]> {
  const groups = new Map<string, SqlRow[]>();
  for (const row of rows) {
    const key = text.safeParse(row.run_id);
    if (!key.success) continue;
    const list = groups.get(key.data);
    if (list === undefined) groups.set(key.data, [row]);
    else list.push(row);
  }
  return groups;
}

function summaryOf(row: SqlRow, gaps: string[]): Omit<RunSummary, 'cost' | 'stale'> {
  const runId = text.safeParse(row.run_id).success ? String(row.run_id) : 'unknown';
  const prefix = `runs.${runId}`;
  return {
    run_id: cell(row.run_id, `${prefix}.run_id`, gaps),
    ticket: cell(row.ticket, `${prefix}.ticket`, gaps),
    repo: cell(row.repo, `${prefix}.repo`, gaps),
    flow: cell(row.flow, `${prefix}.flow`, gaps),
    status: cell(row.status, `${prefix}.status`, gaps),
    last_event_at: cell(row.last_event_at, `${prefix}.last_event_at`, gaps),
  };
}

async function staleOf(processTable: ProcessTable, status: string | null, rows: readonly SqlRow[]): Promise<boolean> {
  if (status === null || !isPhase(status)) return false;
  return !(await hasLiveProcess(processTable, rows));
}

function eventPayload(row: SqlRow, gaps: string[]): JsonValue {
  const id = wholeNumber(row.id);
  const type = text.safeParse(row.type);
  const gap = `events.${id === null ? 'unknown' : String(id)}.payload`;
  if (!type.success) {
    gaps.push(gap);
    return null;
  }
  if (isKnownEventType(type.data)) {
    try {
      const value = readPayload({ payload_json: row.payload_json }, type.data);
      if (value === undefined || !isJsonValue(value)) return null;
      return value;
    } catch {
      gaps.push(gap);
      return null;
    }
  }
  if (row.payload_json === null) return null;
  const raw = z.string().safeParse(row.payload_json);
  if (!raw.success) {
    gaps.push(gap);
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw.data);
    if (!isJsonValue(parsed)) {
      gaps.push(gap);
      return null;
    }
    return parsed;
  } catch {
    gaps.push(gap);
    return null;
  }
}

function readEvent(row: SqlRow, gaps: string[]): EventJson {
  return {
    id: wholeNumber(row.id),
    type: nullableCell(row.type),
    step: nullableCell(row.step),
    role: nullableCell(row.role),
    started_at: nullableCell(row.started_at),
    payload: eventPayload(row, gaps),
  };
}

function readSteps(rows: readonly SqlRow[], gaps: string[]): StepJson[] {
  const steps: StepJson[] = [];
  for (const row of rows) {
    const step = nullableCell(row.step);
    const status = nullableCell(row.status);
    const endedAt = nullableCell(row.ended_at);
    // shortcut: gap name has no attempt, so two finished attempts of one step share steps.<step>.ended_at; add the attempt when a UI must tell them apart.
    if (step !== null && (status === 'done' || status === 'failed') && endedAt === null) gaps.push(`steps.${step}.ended_at`);
    steps.push({
      step,
      attempt: wholeNumber(row.attempt),
      role: nullableCell(row.role),
      status,
      started_at: nullableCell(row.started_at),
      ended_at: endedAt,
    });
  }
  return steps;
}

function readProcesses(rows: readonly SqlRow[]): ProcessJson[] {
  return rows.map((row) => ({
    pid: wholeNumber(row.pid),
    command: nullableCell(row.command),
    step: nullableCell(row.step),
    started_at: nullableCell(row.started_at),
    ended_at: nullableCell(row.ended_at),
  }));
}

function readApprovals(rows: readonly SqlRow[]): ApprovalJson[] {
  return rows.map((row) => ({
    plan_hash: nullableCell(row.plan_hash),
    approver: nullableCell(row.approver),
    client: nullableCell(row.client),
    approved_at: nullableCell(row.approved_at),
  }));
}

function readOutcomes(rows: readonly SqlRow[]): OutcomeJson[] {
  return rows.map((row) => ({
    outcome: nullableCell(row.outcome),
    reason: nullableCell(row.reason),
    recorded_at: nullableCell(row.recorded_at),
  }));
}

/** `since` absent or blank is 0. Anything that is not a string of digits is refused as no events. */
function sinceOf(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return 0;
  const parsed = z.string().regex(/^\d+$/).safeParse(raw);
  return parsed.success ? Number(parsed.data) : undefined;
}

export interface RunListPage {
  schema_version: 1;
  runs: RunSummary[];
}

export interface RunPage {
  schema_version: 1;
  run: RunDetail | null;
}

export interface EventPage {
  schema_version: 1;
  events: EventJson[];
}

/** Every run, newest last event first. Does not call `listRuns`. */
export async function readRunList(options: {
  reader: EventLogReadOnly;
  processTable: ProcessTable;
}): Promise<RunListPage> {
  const { reader, processTable } = options;
  const runs = reader.query(`${LIST_SQL} ORDER BY last_event_at DESC, r.started_at DESC, r.rowid DESC`);
  const costs = costByRun(reader);
  const processes = groupByRun(reader.query('SELECT run_id, pid, command FROM processes WHERE ended_at IS NULL ORDER BY id'));
  const listed: RunSummary[] = [];
  for (const row of runs) {
    const gaps: string[] = [];
    const summary = summaryOf(row, gaps);
    const runId = summary.run_id ?? '';
    listed.push({
      ...summary,
      cost: costText(costs.get(runId)),
      stale: await staleOf(processTable, summary.status, processes.get(runId) ?? []),
    });
  }
  return { schema_version: 1, runs: listed };
}

/** One run, or `run: null` when the id is absent. A bad payload or a finished step with no end is a gap. */
export async function readRun(options: {
  reader: EventLogReadOnly;
  processTable: ProcessTable;
  runId: string;
}): Promise<RunPage> {
  const { reader, processTable, runId } = options;
  const row = reader.query(`${LIST_SQL} WHERE r.run_id = ?`, runId)[0];
  if (row === undefined) return { schema_version: 1, run: null };
  const fieldGaps: string[] = [];
  const summary = summaryOf(row, fieldGaps);
  const gaps: string[] = [];
  const events = reader.query(
    'SELECT id, type, step, role, started_at, payload_json FROM events WHERE run_id = ? ORDER BY id',
    runId,
  );
  const lanes: LaneRow[] = [];
  for (const event of events) {
    const payload = eventPayload(event, gaps);
    const type = nullableCell(event.type);
    const parsedKind = type === 'loop' && isJsonRecord(payload) ? jsonText.safeParse(payload.kind) : undefined;
    const kind = parsedKind?.success === true ? parsedKind.data : null;
    lanes.push({
      source: 'event',
      id: wholeNumber(event.id),
      lane: laneOf({ type, role: nullableCell(event.role), kind }),
    });
  }
  const steps = readSteps(reader.query(
    'SELECT step, attempt, role, status, started_at, ended_at FROM steps WHERE run_id = ? ORDER BY rowid',
    runId,
  ), gaps);
  for (const step of steps) {
    lanes.push({ source: 'step', step: step.step, attempt: step.attempt, lane: laneOf({ role: step.role }) });
  }
  const processes = reader.query(
    'SELECT pid, command, step, started_at, ended_at FROM processes WHERE run_id = ? ORDER BY id',
    runId,
  );
  const live = processes.filter((process) => process.ended_at === null);
  for (const gap of fieldGaps) gaps.push(gap);
  return {
    schema_version: 1,
    run: {
      ...summary,
      cost: costText(costByRun(reader).get(runId)),
      stale: await staleOf(processTable, summary.status, live),
      steps,
      processes: readProcesses(processes),
      approvals: readApprovals(reader.query(
        'SELECT plan_hash, approver, client, approved_at FROM approvals WHERE run_id = ? ORDER BY id',
        runId,
      )),
      outcomes: readOutcomes(reader.query(
        'SELECT outcome, reason, recorded_at FROM outcomes WHERE run_id = ? ORDER BY id',
        runId,
      )),
      gaps,
      lanes,
    },
  };
}

/** Events with `id` greater than `since`, lowest id first. A bad `since` is an empty list. */
export function readEvents(options: {
  reader: EventLogReadOnly;
  runId: string;
  since: string | undefined;
}): EventPage {
  const since = sinceOf(options.since);
  if (since === undefined) return { schema_version: 1, events: [] };
  const gaps: string[] = [];
  const events = options.reader
    .query(
      'SELECT id, type, step, role, started_at, payload_json FROM events WHERE run_id = ? AND id > ? ORDER BY id',
      options.runId,
      since,
    )
    .map((row) => readEvent(row, gaps));
  return { schema_version: 1, events };
}
