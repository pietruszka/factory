import { writeReport } from '../run-folder/report.js';
import { readRun, type RunStateContext, type RunStatus } from '../run-state/context.js';
import { findLatestRun, findOpenRun } from '../run-state/find-run.js';
import { enterLoop, type LoopDecision, type LoopKind } from '../run-state/loops.js';
import { currentPart, partText, type CurrentPart } from '../run-state/parts.js';
import { phasesOf, transition, type TransitionOptions } from '../run-state/transition.js';

export interface Run {
  readonly runId: string;
  readonly repo: string;
  readonly ticket: string;
  readonly flow: string;
  readonly context: RunStateContext;
  status(): RunStatus;
  baseCommit(): string;
  /** The plan part the run works on. Undefined for a plan with one part. */
  part(): CurrentPart | undefined;
  transition(to: RunStatus, options?: TransitionOptions): void;
  enterLoop(kind: LoopKind, limit: number): LoopDecision;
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
    part() {
      return currentPart(context.reader, runId);
    },
    transition(to, options) {
      transition(context, runId, to, options);
    },
    enterLoop(kind, limit) {
      return enterLoop(context, runId, kind, limit);
    },
  };
}

function phaseIndex(flow: string, phase: RunStatus): number {
  // SAFETY: phasesOf returns a tuple of RunStatus values; widening it only lets indexOf accept any RunStatus.
  return (phasesOf(flow) as readonly RunStatus[]).indexOf(phase);
}

/** Moves the run forward through the phases up to and including `target`. Not a Run member. */
export function advanceRunTo(run: Run, target: RunStatus): void {
  const phases = phasesOf(run.flow);
  const from = phaseIndex(run.flow, run.status());
  const to = phaseIndex(run.flow, target);
  if (from < 0 || to < from) return;
  for (const phase of phases.slice(from + 1, to + 1)) run.transition(phase);
}

/** The ticket as a message names it, with the plan part when there are several: `FE-1 part 2 of 3 (Delete a todo)`. Not a Run member. */
export function workName(run: Run): string {
  const part = run.part();
  return part === undefined ? run.ticket : `${run.ticket} ${partText(part)}`;
}

/** One read of `runs.tier` for the shadow verdict. Not a Run member. */
export function tierOf(run: Run): string {
  const tier = run.context.reader.query('SELECT tier FROM runs WHERE run_id = ?', run.runId)[0]?.tier;
  return tier === null || tier === undefined ? '' : String(tier);
}

export interface StopOptions {
  next: string;
  /** Set when this call also writes report.md. `stopStage` writes the report itself. */
  worktreePath?: string;
}

/** Status, then `run_stop` (its `next` names the plan part when there are several), then the report when `worktreePath` is set. Not a Run member. */
export function stop(run: Run, to: RunStatus, options: StopOptions): void {
  run.transition(to);
  const part = run.part();
  run.context.log.appendEvent({
    run_id: run.runId,
    type: 'run_stop',
    status: to,
    payload: { next: part === undefined ? options.next : `Stopped in ${partText(part)}. ${options.next}` },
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

/**
 * Whether the stop the run is in already has its `run_stop`. A cap saves it before the status changes, so this looks
 * from the status before the stop on. An earlier stop of the same kind, before a resume, does not count.
 */
export function hasRunStop(run: Run): boolean {
  return (
    run.context.reader.query(
      `SELECT 1 AS ok FROM events
        WHERE run_id = ? AND type = 'run_stop' AND status = ?
          AND id > COALESCE((SELECT id FROM events WHERE run_id = ? AND type = 'run_status' ORDER BY id DESC LIMIT 1 OFFSET 1), 0)
        LIMIT 1`,
      run.runId,
      run.status(),
      run.runId,
    ).length > 0
  );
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
