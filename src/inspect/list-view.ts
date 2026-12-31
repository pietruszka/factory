import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import { fixLoopCap } from '../config/load.js';
import { currentStepOf, runHistoryOfRows } from '../event-log/history.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readTolerantPayload } from '../event-log/payloads.js';
import { isPhase, RUN_STATUSES, type RunStatus } from '../event-log/schema.js';
import { isJsonRecord, jsonText } from '../platform/json.js';
import type { ProcessTable } from '../ports/process-table.js';
import { readTicketSnapshot } from '../run-folder/intake.js';
import { countFixLoops } from '../run-state/fix-loops.js';
import { draftPrsOf } from '../run-state/parts.js';
import { runDuration } from '../run-state/run-duration.js';
import { nextOf, REPLACED_SQL } from '../status/next-of.js';
import { costByRun, hasLiveProcess, type RunCostTotals } from '../status/run-facts.js';
import { costText } from './cost-text.js';
import { laneOf, type Lane } from './lanes.js';
import { refinementLine } from './refinement.js';
import { textCell } from './sql-cells.js';

const DASH = '\u2013';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_COLUMNS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens'] as const;
const LANES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;
const STEP_STATES = ['pending', 'running', 'done', 'failed'] as const;

type SqlRow = Record<string, SQLOutputValue>;
type LaneState = (typeof STEP_STATES)[number];

interface ListRun {
  run_id: string | null;
  repo: string | null;
  tier: string | null;
  ticket: string | null;
  flow: string | null;
  status: RunStatus | null;
  summary: string | null;
  cost: string;
  duration: string;
  tokens: string;
  step: string | null;
  attempt: number | null;
  next: string | null;
  last_event_at: string | null;
  started_at: string | null;
  stale: boolean;
  reason: string | null;
  refinement_line: string | null;
  cap_usd_effective: number | null;
  spent_usd: number | null;
  pr: { number: number; url?: string } | null;
  /** Every pull request of the run, when it has more than one. */
  prs?: number[];
  /** `per_part` is set when the cap counts for each plan part. */
  fix_loops: { count: number; cap: number | null; per_part?: true };
  lanes: Record<Lane, LaneState>;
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
  nowIso: string;
  processTable: ProcessTable;
}

interface Mark {
  at: string;
  step: boolean;
  seq: number;
  state: LaneState;
}

function asNumber(value: SQLOutputValue | undefined): number | null {
  const parsed = z.number().finite().safeParse(value);
  if (parsed.success) return parsed.data;
  const big = z.bigint().safeParse(value);
  return big.success ? Number(big.data) : null;
}

function asStatus(value: SQLOutputValue | undefined): RunStatus | null {
  const parsed = z.enum(RUN_STATUSES).safeParse(textCell(value));
  return parsed.success ? parsed.data : null;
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
    const key = textCell(row.run_id);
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
    const key = textCell(row.run_id);
    if (key !== null) index.set(key, row);
  }
  return index;
}

function latestOf(rows: readonly SqlRow[], type: string): SqlRow | undefined {
  let latest: SqlRow | undefined;
  for (const row of rows) {
    if (textCell(row.type) === type) latest = row;
  }
  return latest;
}


function loopKind(type: string | null, payload: SQLOutputValue | undefined): string | null {
  const raw = jsonText.safeParse(payload);
  if (type !== 'loop' || !raw.success) return null;
  try {
    const parsed: unknown = JSON.parse(raw.data);
    if (!isJsonRecord(parsed)) return null;
    const kind = jsonText.safeParse(parsed.kind);
    return kind.success ? kind.data : null;
  } catch {
    return null;
  }
}

function later(mark: Mark, seen: Mark): boolean {
  if (mark.at !== seen.at) return mark.at > seen.at;
  // Same started_at: a step beats an event. Two of one kind: the higher id or rowid wins.
  if (mark.step !== seen.step) return mark.step;
  return mark.seq > seen.seq;
}

/** Events that name a lane outcome. `usage` and `write_scope` do not. */
const LANE_EVENTS = new Set(['route', 'draft_pr', 'gate', 'verifier', 'review', 'loop']);

function lanesOf(events: readonly SqlRow[], steps: readonly SqlRow[]): Record<Lane, LaneState> {
  const marks = new Map<Lane, Mark>();
  const consider = (lane: Lane | null, mark: Mark): void => {
    if (lane === null) return;
    const seen = marks.get(lane);
    if (seen === undefined || later(mark, seen)) marks.set(lane, mark);
  };
  for (const row of events) {
    const type = textCell(row.type);
    if (type === null || !LANE_EVENTS.has(type)) continue;
    consider(laneOf({ type, role: textCell(row.role), kind: loopKind(type, row.payload_json) }), {
      at: textCell(row.started_at) ?? '',
      step: false,
      seq: asNumber(row.id) ?? 0,
      state: textCell(row.status) === 'failed' ? 'failed' : 'done',
    });
  }
  for (const row of steps) {
    const status = textCell(row.status);
    if (status !== 'pending' && status !== 'running' && status !== 'done' && status !== 'failed') continue;
    consider(laneOf({ role: textCell(row.role) }), {
      at: textCell(row.started_at) ?? '',
      step: true,
      seq: asNumber(row.rowid) ?? 0,
      state: status,
    });
  }
  const lanes: Record<Lane, LaneState> = {
    router: 'pending',
    planner: 'pending',
    builder: 'pending',
    gates: 'pending',
    verifiers: 'pending',
    reviewer: 'pending',
  };
  for (const lane of LANES) lanes[lane] = marks.get(lane)?.state ?? 'pending';
  return lanes;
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

async function staleOf(processTable: ProcessTable, status: RunStatus | null, rows: readonly SqlRow[]): Promise<boolean> {
  if (status === null || !isPhase(status)) return false;
  return !(await hasLiveProcess(processTable, rows));
}

/** The run list page. Own SQL. Does not import `src/inspect/read.ts` and does not call `listRuns`. */
export async function readListView({ reader, env, nowMs, nowIso, processTable }: ReadListViewOptions): Promise<ListView> {
  const runs = reader.query(
    `SELECT r.run_id, r.ticket, r.repo, r.flow, r.tier, r.status, r.started_at, r.ended_at, r.cap_usd_effective,
            ${REPLACED_SQL} AS replaced,
            COALESCE((SELECT MAX(e.started_at) FROM events e WHERE e.run_id = r.run_id), r.started_at) AS last_event_at
       FROM runs r
      ORDER BY last_event_at DESC, r.started_at DESC, r.rowid DESC`,
  );
  const costs = costByRun(reader);
  const steps = groupByRun(reader.query(
    'SELECT rowid, run_id, step, attempt, role, status, started_at FROM steps ORDER BY rowid',
  ));
  const events = groupByRun(reader.query(
    'SELECT id, run_id, type, role, status, started_at, payload_json FROM events ORDER BY id',
  ));
  const processes = groupByRun(reader.query(
    'SELECT run_id, pid, start_time FROM processes WHERE ended_at IS NULL ORDER BY id',
  ));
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

  const listed: ListRun[] = [];
  const phase: Array<{ status: RunStatus; ticket: string | null; runId: string }> = [];
  const weekTotals: RunCostTotals[] = [];
  let weekCount = 0;
  for (const row of runs) {
    const runId = textCell(row.run_id) ?? '';
    const ticket = textCell(row.ticket);
    const repo = textCell(row.repo);
    const flow = textCell(row.flow);
    const status = asStatus(row.status);
    const lastEventAt = textCell(row.last_event_at);
    const eventRows = events.get(runId) ?? [];
    const stepRows = steps.get(runId) ?? [];
    const current = currentStepOf(stepRows);
    const history = runHistoryOfRows(eventRows);
    const stop = status === null ? undefined : readTolerantPayload(history.latestStop(status), 'run_stop');
    const route = readTolerantPayload(latestOf(eventRows, 'route'), 'route');
    const stale = await staleOf(processTable, status, processes.get(runId) ?? []);
    const snapshot = repo !== null && ticket !== null ? readTicketSnapshot({ env, repo, ticket, runId }) : undefined;
    const prs = draftPrsOf(eventRows, readTolerantPayload).drafts.map((draft) => draft.number);
    listed.push({
      run_id: textCell(row.run_id),
      repo,
      tier: textCell(row.tier),
      ticket,
      flow,
      status,
      summary: snapshot?.ticket.summary ?? null,
      cost: costText(costs.get(runId)),
      duration: runDuration(
        textCell(row.started_at),
        status !== null && isPhase(status) ? (stale ? lastEventAt : nowIso) : textCell(row.ended_at),
        eventRows.filter((event) => textCell(event.type) === 'run_status'),
      ),
      tokens: tokenText(tokens.get(runId)),
      step: current?.step ?? null,
      attempt: current?.attempt ?? null,
      next: status === null || ticket === null ? null : nextOf(status, ticket, { stopNext: stop?.next, routeNext: route?.next }, row.replaced === 1) ?? null,
      last_event_at: lastEventAt,
      started_at: textCell(row.started_at),
      stale,
      reason: route === undefined || route.decision === 'accept' ? null : route.reason,
      refinement_line: flow === 'C' ? refinementLine(status, eventRows) : null,
      cap_usd_effective: asNumber(row.cap_usd_effective),
      spent_usd: stop?.spentUsd ?? null,
      pr: readTolerantPayload(history.latestDraftPr(), 'draft_pr') ?? null,
      ...(prs.length > 1 && { prs }),
      fix_loops: {
        count: countFixLoops(eventRows.filter((event) => textCell(event.type) === 'loop')),
        cap: fixLoopCap(env, flow),
        ...(latestOf(eventRows, 'part_started') !== undefined && { per_part: true }),
      },
      lanes: lanesOf(eventRows, stepRows),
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
      : { count: 1, status: only.status, step: currentStepOf(steps.get(only.runId) ?? [])?.step ?? null, ticket: only.ticket },
    week: { count: weekCount, cost: mergedCost(weekTotals) },
  };
}
