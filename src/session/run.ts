import { writeReport } from '../run-folder/report.js';
import { readRun, type RunStateContext, type RunStatus } from '../run-state/context.js';
import { findLatestRun, findOpenRun } from '../run-state/find-run.js';
import { enterLoop, type LoopDecision, type LoopKind } from '../run-state/loops.js';
import { transition } from '../run-state/transition.js';

export interface Run {
  readonly runId: string;
  readonly repo: string;
  readonly ticket: string;
  readonly flow: string;
  readonly context: RunStateContext;
  status(): RunStatus;
  baseCommit(): string;
  transition(to: RunStatus): void;
  enterLoop(kind: LoopKind): LoopDecision;
}

interface BoundRun {
  runId: string;
  repo: string;
  ticket: string;
  flow: string;
}

function bindRun(context: RunStateContext, ids: BoundRun): Run {
  const { runId, repo, ticket, flow } = ids;
  return {
    runId,
    repo,
    ticket,
    flow,
    context,
    status() {
      return readRun(context, runId).status;
    },
    baseCommit() {
      // String() matches the call sites this replaced: a null column becomes "null".
      return String(context.reader.query('SELECT base_commit FROM runs WHERE run_id = ?', runId)[0]?.base_commit);
    },
    transition(to) {
      transition(context, runId, to);
    },
    enterLoop(kind) {
      return enterLoop(context, runId, kind);
    },
  };
}

/** One read of `runs.tier` for the shadow verdict. Not a Run member. */
export function tierOf(run: Run): string {
  const tier = run.context.reader.query('SELECT tier FROM runs WHERE run_id = ?', run.runId)[0]?.tier;
  return tier === null || tier === undefined ? '' : String(tier);
}

export interface StopOptions {
  next: string;
  /** Passed only by the 4 sites that write report.md. The run folder is not on the Run (FAC-177). */
  worktreePath?: string;
}

/** Status, then `run_stop`, then the report when `worktreePath` is set. Not a Run member. */
export function stop(run: Run, to: RunStatus, options: StopOptions): void {
  run.transition(to);
  run.context.log.appendEvent({
    run_id: run.runId,
    type: 'run_stop',
    status: to,
    payload: { next: options.next },
  });
  if (options.worktreePath !== undefined) {
    writeReport({
      env: run.context.env,
      log: run.context.reader,
      runId: run.runId,
      worktreePath: options.worktreePath,
    });
  }
}

/** The run with this id. A missing run is `readRun`'s by-id `run_not_found`. */
export function runById(context: RunStateContext, runId: string): Run {
  const row = readRun(context, runId);
  return bindRun(context, { runId, repo: row.repo, ticket: row.ticket, flow: row.flow });
}

/** The open or latest run of `repo` and `ticket`, or undefined when there is none. */
export function findBoundRun(
  context: RunStateContext,
  target: { repo: string; ticket: string; which: 'open' | 'latest' },
): Run | undefined {
  const found =
    target.which === 'open'
      ? findOpenRun(context.reader, target.repo, target.ticket)
      : findLatestRun(context.reader, target.repo, target.ticket);
  if (found === undefined) return undefined;
  return bindRun(context, { runId: found.runId, repo: target.repo, ticket: target.ticket, flow: found.flow });
}
