import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import { currentStepOf, openRunHistory } from '../event-log/history.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import type { Deps } from '../platform/deps.js';
import type { ProcessTable } from '../ports/process-table.js';
import { currentPart } from '../run-state/parts.js';
import { pauseNext } from '../run-state/pre-approval-next.js';
import { startsNewRun } from '../event-log/schema.js';
import { ALL_PHASES } from '../run-state/transition.js';
import { costByRun, hasLiveProcess, statusCost } from './run-facts.js';

/** One run as `factory status` shows it. */
export interface StatusRow {
  run_id: string;
  ticket: string;
  repo: string;
  flow: string;
  status: string;
  current_step: string | null;
  /** Set only when listing one ticket: the plan part an unfinished run is in, of a plan with several. */
  part?: { part: number; total: number; title: string };
  cost_usd?: number;
  cost_source?: 'reported' | 'estimated';
  /** Set only when listing one ticket: the router's rule and the next action. */
  rule?: string;
  next?: string;
  /** Set only when listing one ticket and the run has a shadow verdict: all four, or none. */
  shadow_would_approve?: boolean;
  shadow_plan_hash?: string;
  approval?: 'approved' | 'not_approved';
  approval_plan_hash?: string;
  /** Set only when listing one ticket and the run has an outcome row: the newest one. */
  outcome?: string;
  outcome_reason?: string;
  last_event_at: string;
  elapsed_ms: number;
  stale: boolean;
}

const StatusRowSchema = z.strictObject({
  run_id: z.string().min(1),
  ticket: z.string().min(1),
  repo: z.string().min(1),
  flow: z.string().min(1),
  status: z.string().min(1),
  current_step: z.string().min(1).nullable(),
  part: z.strictObject({ part: z.number().int(), total: z.number().int(), title: z.string().min(1) }).optional(),
  cost_usd: z.number().finite().optional(),
  cost_source: z.enum(['reported', 'estimated']).optional(),
  rule: z.string().min(1).optional(),
  next: z.string().min(1).optional(),
  shadow_would_approve: z.boolean().optional(),
  shadow_plan_hash: z.string().min(1).optional(),
  approval: z.enum(['approved', 'not_approved']).optional(),
  approval_plan_hash: z.string().min(1).optional(),
  outcome: z.string().min(1).optional(),
  outcome_reason: z.string().min(1).optional(),
  last_event_at: z.iso.datetime({ offset: true }),
  elapsed_ms: z.number().finite(),
  stale: z.boolean(),
});

const DiskReportSchema = z.strictObject({
  worktrees: z.number().nonnegative(),
  runs: z.number().nonnegative(),
  db: z.number().nonnegative(),
  total: z.number().nonnegative(),
  warning: z.string().min(1).optional(),
});

/** The `data` of `factory status --json`. */
export const StatusDocumentSchema = z.strictObject({
  schema_version: z.literal(1),
  rows: z.array(StatusRowSchema),
  /** Disk use per area; absent when there is no event log. */
  disk: DiskReportSchema.optional(),
});

/** How many finished runs are listed besides the active ones. */
const RECENT_RUNS = 10;

export interface ListRunsOptions {
  reader: EventLogReadOnly;
  deps: Deps;
  processTable: ProcessTable;
  /** Only the runs of this ticket (any repo). Absent means every run. */
  ticket?: string;
}

type Row = Record<string, SQLOutputValue>;
type ShadowFields = Pick<StatusRow, 'shadow_would_approve' | 'shadow_plan_hash' | 'approval' | 'approval_plan_hash'>;

const sqlList = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(', ');
const PHASES_SQL = sqlList(ALL_PHASES);

const groupBy = (rows: readonly Row[]): Map<string, Row[]> => {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = String(row.run_id);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
};

interface RouteNotes {
  rule?: string;
  /** The route event's `next`, when that event exists. */
  routeNext?: string;
  /** The latest `run_stop` whose status is still the run status. */
  stopNext?: string;
}

function noted(notes: RouteNotes, next?: string): Pick<StatusRow, 'rule' | 'next'> {
  const rule = notes.rule === undefined ? {} : { rule: notes.rule };
  return next === undefined ? rule : { ...rule, next };
}

/**
 * `passed` has no next step. `refused`, `breach` and `abandoned` start again with `factory run`, unless a newer run replaced them.
 * An `approved` flow C run is planned next. A matching `run_stop` wins. `awaiting_mockup_approval` names approve and change. Only `awaiting_approval` keeps the route next. `planning` waits.
 * `needs_human` with no stored stop names abandon or plan. Every other status keeps the rule only.
 */
function nextForEnded(
  filter: string | undefined,
  status: string,
  rowTicket: string,
  notes: RouteNotes,
  replaced: boolean,
): Pick<StatusRow, 'rule' | 'next'> {
  if (filter === undefined) return {};
  if (status === 'passed') return notes.rule === undefined ? {} : { rule: notes.rule };
  if (startsNewRun(status) && replaced) return noted(notes);
  if (startsNewRun(status)) return noted(notes, status === 'approved' ? `factory plan ${rowTicket}` : `factory run ${rowTicket}`);
  if (notes.stopNext !== undefined) return noted(notes, notes.stopNext);
  if (status === 'awaiting_approval') return noted(notes, notes.routeNext);
  if (status === 'awaiting_mockup_approval') return noted(notes, pauseNext(rowTicket));
  if (status === 'planning') return noted(notes, 'Wait for the plan step to finish.');
  if (status === 'needs_human') {
    return noted(notes, `Read why the run stopped, then factory abandon ${rowTicket} or factory plan ${rowTicket}`);
  }
  return notes.rule === undefined ? {} : { rule: notes.rule };
}

/** The rule, the route next, and the latest `run_stop` that is still the run status. */
function routeNotes(reader: EventLogReadOnly, runId: string, status: string): RouteNotes {
  const routed = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'route' ORDER BY id LIMIT 1", runId)[0];
  const stop = openRunHistory(reader, runId).latestStop(status);
  const notes: RouteNotes = {};
  if (routed !== undefined) {
    const payload = readPayload(routed, 'route');
    notes.rule = payload.rule;
    notes.routeNext = payload.next;
  }
  if (stop !== undefined) notes.stopNext = readPayload(stop, 'run_stop').next;
  return notes;
}

/** The run's latest shadow verdict and whether that same plan hash is approved. Nothing when the run has no verdict. */
function shadowNotes(reader: EventLogReadOnly, runId: string): ShadowFields {
  const verdict = reader.query(
    'SELECT plan_hash, would_approve FROM shadow_verdicts WHERE run_id = ? ORDER BY id DESC LIMIT 1',
    runId,
  )[0];
  if (verdict === undefined) return {};
  const planHash = String(verdict.plan_hash);
  const approved = reader.query('SELECT id FROM approvals WHERE run_id = ? AND plan_hash = ? LIMIT 1', runId, planHash).length > 0;
  return {
    shadow_would_approve: Number(verdict.would_approve) === 1,
    shadow_plan_hash: planHash,
    approval: approved ? 'approved' : 'not_approved',
    approval_plan_hash: planHash,
  };
}

/** The run's newest outcome and its reason. Nothing when the run has no outcome row; no reason when it is null. */
function outcomeNotes(reader: EventLogReadOnly, runId: string): Pick<StatusRow, 'outcome' | 'outcome_reason'> {
  const row = reader.query('SELECT outcome, reason FROM outcomes WHERE run_id = ? ORDER BY id DESC LIMIT 1', runId)[0];
  if (row === undefined) return {};
  return row.reason === null ? { outcome: String(row.outcome) } : { outcome: String(row.outcome), outcome_reason: String(row.reason) };
}

/**
 * Active runs (stored status is a phase) first, newest last event first, then the 10 most recent
 * finished runs. Reads only: a run whose process is gone is marked `stale` in the result, and its
 * stored status is left alone. With `ticket`, only that ticket's runs, in every repo.
 */
export async function listRuns(options: ListRunsOptions): Promise<StatusRow[]> {
  const { reader, deps, processTable, ticket } = options;
  const runs = reader.query(
    `SELECT r.run_id, r.ticket, r.repo, r.flow, r.status,
            EXISTS (SELECT 1 FROM runs n WHERE n.repo = r.repo AND n.ticket = r.ticket AND (n.started_at, n.rowid) > (r.started_at, r.rowid)) AS replaced,
            COALESCE((SELECT MAX(e.started_at) FROM events e WHERE e.run_id = r.run_id), r.started_at) AS last_event_at
       FROM runs r
      WHERE (? IS NULL OR r.ticket = ?)
      ORDER BY (r.status IN (${PHASES_SQL})) DESC, last_event_at DESC, r.started_at DESC, r.rowid DESC`,
    ticket ?? null,
    ticket ?? null,
  );
  // SAFETY: status is a string column, and the cast only lets ALL_PHASES.includes test whether it is one of the phases.
  const active = runs.filter((run) => ALL_PHASES.includes(run.status as (typeof ALL_PHASES)[number]));
  const finished = runs.filter((run) => !active.includes(run)).slice(0, RECENT_RUNS);
  const shown = [...active, ...finished];

  const costs = costByRun(reader);
  const steps = groupBy(reader.query('SELECT run_id, step, attempt, status FROM steps ORDER BY rowid'));
  const processes = groupBy(
    reader.query(`SELECT run_id, pid, start_time FROM processes WHERE ended_at IS NULL ORDER BY id`),
  );

  const now = deps.now();
  const rows: StatusRow[] = [];
  for (const run of shown) {
    const runId = String(run.run_id);
    const rowTicket = String(run.ticket);
    const status = String(run.status);
    const lastEventAt = String(run.last_event_at);
    const isActive = active.includes(run);
    const notes = nextForEnded(ticket, status, rowTicket, ticket === undefined ? {} : routeNotes(reader, runId, status), run.replaced === 1);
    const part = ticket === undefined || status === 'passed' ? undefined : currentPart(reader, runId);
    const shadow: ShadowFields = ticket === undefined ? {} : shadowNotes(reader, runId);
    const outcome: Pick<StatusRow, 'outcome' | 'outcome_reason'> = ticket === undefined ? {} : outcomeNotes(reader, runId);
    rows.push({
      run_id: runId,
      ticket: rowTicket,
      repo: String(run.repo),
      flow: String(run.flow),
      status,
      current_step: currentStepOf(steps.get(runId) ?? [])?.step ?? null,
      ...(part && { part: { part: part.part, total: part.total, title: part.title } }),
      ...statusCost(costs.get(runId)),
      ...notes,
      ...shadow,
      ...outcome,
      last_event_at: lastEventAt,
      elapsed_ms: now - Date.parse(lastEventAt),
      stale: isActive && !(await hasLiveProcess(processTable, processes.get(runId) ?? [])),
    });
  }
  return rows;
}
