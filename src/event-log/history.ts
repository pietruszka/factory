import type { SQLOutputValue } from 'node:sqlite';

import { resolveComparablePath } from '../platform/path-helpers.js';
import { readPresentPayload, type EventPayload } from './payloads.js';
import { isPhase, type RunStatus } from './schema.js';

type Row = Record<string, SQLOutputValue>;

/** The one read this module needs, so the event-log writers can pass their own. */
export interface HistoryReader {
  query(sql: string, ...params: Array<string | number | null>): Row[];
}

interface StepAttempt {
  attempt: number;
  status: string;
  exitReason: string | undefined;
}

/**
 * Questions about a run's past. An event comes back as its row, so the caller picks the read: `readPayload`
 * refuses a missing payload, `readPresentPayload` reads it as nothing. Both refuse a damaged one.
 */
export interface RunHistory {
  /** The latest `run_stop` saved with this status. */
  latestStop(status: string): Row | undefined;
  latestReview(): Row | undefined;
  /** The phase a run with this status sits in, or the phase its stop left. Undefined when `transition` did not write that stop. */
  phaseLeft<S extends string>(status: S): S | RunStatus | undefined;
  latestAttempt(stepId: string): StepAttempt | undefined;
  /**
   * The latest `worktree_created`, and whether a later `worktree_removed` names that same path. `read` decides
   * whether a damaged event throws or reads as nothing. A damaged remove then leaves `removed` false.
   * `base_commit` is the commit the run started from. Not `runs.base_commit`: a resume moves that to HEAD.
   */
  worktree(read: typeof readPresentPayload): (Pick<EventPayload<'worktree_created'>, 'path' | 'mode' | 'base_commit'> & { removed: boolean }) | undefined;
}

/** The latest-event questions over one run's rows in id order, so a list can load every run at once. */
export function runHistoryOfRows<T extends { type?: unknown; status?: unknown }>(rows: readonly T[]) {
  return {
    latestStop: (status: string): T | undefined => rows.filter((row) => row.type === 'run_stop' && row.status === status).at(-1),
    latestDraftPr: (): T | undefined => rows.filter((row) => row.type === 'draft_pr').at(-1),
  };
}

export function openRunHistory(reader: HistoryReader, runId: string): RunHistory {
  const latest = (type: string, status: string | null = null): Row | undefined =>
    reader.query(
      'SELECT id, status, payload_json FROM events WHERE run_id = ? AND type = ? AND (? IS NULL OR status = ?) ORDER BY id DESC LIMIT 1',
      runId,
      type,
      status,
      status,
    )[0];
  return {
    latestStop: (status) => latest('run_stop', status),
    latestReview: () => latest('review'),
    phaseLeft(status) {
      if (isPhase(status)) return status;
      const last = latest('run_status');
      const from = last?.status === status ? readPresentPayload(last, 'run_status')?.from : undefined;
      return from !== undefined && isPhase(from) ? from : undefined;
    },
    latestAttempt(stepId) {
      const row = reader.query(
        'SELECT attempt, status, exit_reason FROM steps WHERE run_id = ? AND step = ? ORDER BY attempt DESC LIMIT 1',
        runId,
        stepId,
      )[0];
      if (row === undefined) return undefined;
      return {
        attempt: Number(row.attempt),
        status: String(row.status),
        exitReason: row.exit_reason === null ? undefined : String(row.exit_reason),
      };
    },
    worktree(read) {
      const made = latest('worktree_created');
      const gone = latest('worktree_removed');
      const created = read(made, 'worktree_created');
      const removed = read(gone, 'worktree_removed');
      if (created === undefined) return undefined;
      return {
        path: created.path,
        mode: created.mode,
        base_commit: created.base_commit,
        removed: removed !== undefined && Number(gone?.id) > Number(made?.id)
          && resolveComparablePath(removed.path) === resolveComparablePath(created.path),
      };
    },
  };
}

/**
 * The step whose latest attempt is not done (the first one, in the order the steps were first recorded), else the
 * last step whose latest attempt is done, else null. Takes one run's rows, so a list can load every run at once.
 */
export function currentStepOf(stepRows: readonly Row[]): { step: string; attempt: number } | null {
  const latest = new Map<string, { step: string; attempt: number; done: boolean }>();
  for (const row of stepRows) {
    const step = String(row.step);
    const attempt = Number(row.attempt);
    const seen = latest.get(step);
    if (seen === undefined || attempt > seen.attempt) latest.set(step, { step, attempt, done: row.status === 'done' });
  }
  const steps = [...latest.values()];
  const current = steps.find(({ done }) => !done) ?? steps.at(-1);
  return current === undefined ? null : { step: current.step, attempt: current.attempt };
}
