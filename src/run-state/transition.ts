import { openRunHistory } from '../event-log/history.js';
import { readPayload } from '../event-log/payloads.js';
import { ALL_PHASES, isPhase, NON_RESUMABLE_RUN_STATUSES, phasesOf, STOP_STATUSES } from '../event-log/schema.js';
import { runKilled } from '../event-log/writers.js';
import { FactoryError } from '../platform/errors.js';
import { openRunFolder } from '../run-folder/folder.js';
import { canPassFromReport } from '../run-folder/report.js';
import { isoNow, readRun, type RunStateContext, type RunStatus } from './context.js';
import { draftPrs } from './parts.js';

export { ALL_PHASES, phasesOf };

export interface TransitionOptions {
  /** Set only when the user asked to continue the run. */
  resume?: boolean;
  /** Set only when a plan part was committed and the next one is built: `reviewing` goes back to `building`. */
  nextPart?: boolean;
}

const EVENT_TYPE = 'run_status';

function isFinal(status: RunStatus): boolean {
  // SAFETY: NON_RESUMABLE_RUN_STATUSES is a tuple of RunStatus values, so widening it to readonly RunStatus[] only lets includes accept any RunStatus.
  return (NON_RESUMABLE_RUN_STATUSES as readonly RunStatus[]).includes(status);
}

/**
 * The phase a run goes back to when it is resumed: its own status when it sits in a phase, the phase it left
 * when it stopped, and undefined when that is not known (the stop was not written by `transition`).
 */
export function phaseToResume(context: RunStateContext, runId: string): RunStatus | undefined {
  return openRunHistory(context.reader, runId).phaseLeft(readRun(context, runId).status);
}

/** The statuses a run can move to from `from`. A stopped run goes back to the phase it left, or to any phase of its flow when that is not known. */
function legalTargets(from: RunStatus, left: RunStatus | undefined, flow: string): readonly RunStatus[] {
  const phases = phasesOf(flow);
  // Flow C ends as `approved`, never as `passed`, and a change request loops back to the wait.
  if (from === 'awaiting_mockup_approval') return ['approved', 'changes_requested', ...STOP_STATUSES];
  if (from === 'changes_requested') return ['awaiting_mockup_approval', ...STOP_STATUSES];
  if (isPhase(from)) {
    // SAFETY: phasesOf returns a tuple of RunStatus values; widening it only lets indexOf accept any RunStatus.
    const index = (phases as readonly RunStatus[]).indexOf(from);
    const next = (index < 0 ? undefined : phases[index + 1]) ?? 'passed';
    // A revision sends an awaiting plan back to planning; building cannot go back.
    return from === 'awaiting_approval' ? ['planning', next, ...STOP_STATUSES] : [next, ...STOP_STATUSES];
  }
  if (isFinal(from)) {
    return [];
  }
  const back = left === undefined ? phases : [left];
  return [...back, 'abandoned'];
}

function illegal(runId: string, from: RunStatus, to: RunStatus, targets: readonly RunStatus[]): FactoryError {
  return new FactoryError({
    code: 'illegal_transition',
    message: `Run ${runId} cannot move from ${from} to ${to}.`,
    where: `runs.status (${runId})`,
    next:
      targets.length === 0
        ? `A run in ${from} is final. Start a new run for the ticket instead.`
        : `From ${from} a run can move to: ${targets.join(', ')}.`,
    exitCode: 2,
  });
}

function cannotPass(runId: string, runFolder: string, gap?: 'review' | 'draft_pr'): FactoryError {
  const message =
    gap === 'review'
      ? `Run ${runId} cannot pass: flow A has no approving review event.`
      : gap === 'draft_pr'
        ? `Run ${runId} cannot pass: flow A has no draft_pr event.`
        : `Run ${runId} cannot pass: the report in ${runFolder} does not list every required artifact as present.`;
  const next =
    gap === 'review'
      ? 'Record an approving review event, then move the run to passed.'
      : gap === 'draft_pr'
        ? 'Record a draft_pr event, then move the run to passed.'
        : 'Write the missing artifacts and the report again, then move the run to passed.';
  return new FactoryError({
    code: 'passed_refused',
    message,
    where: runFolder,
    next,
    exitCode: 2,
  });
}

/** A review event whose outcome is approve. A changes_requested outcome does not count. */
function approvingReview(context: RunStateContext, runId: string): boolean {
  const rows = context.reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'review'", runId);
  return rows.some((row) => readPayload(row, 'review').outcome === 'approve');
}

/** Whether `factory kill` or `factory abandon` has ended the run under the command that works on it. */
export const isCancelled = (status: RunStatus): status is 'killed' | 'abandoned' => status === 'killed' || status === 'abandoned';

/** Throws `run_killed` once `factory kill` or `factory abandon` has stopped the run. Call it before work that they must prevent. */
export function assertNotKilled(context: Pick<RunStateContext, 'reader'>, runId: string): void {
  const { status, ticket } = readRun(context, runId);
  if (isCancelled(status)) throw runKilled(runId, ticket, status);
}

/**
 * Moves a run to `to`. The only production writer of `runs.status`: it refuses an illegal move as
 * `illegal_transition` and leaves the stored status unchanged. `passed` also needs `canPassFromReport`.
 * Flow A also needs an approving `review` event and a `draft_pr` event, one for each plan part. Moving to the status the run already has changes nothing.
 * `killed` is left only by `abandoned` or with `resume`, so the command that was working on the run cannot take it back.
 */
export function transition(context: RunStateContext, runId: string, to: RunStatus, options: TransitionOptions = {}): void {
  const run = readRun(context, runId);
  if (run.status === to) {
    return;
  }
  if (run.status === 'killed' && to !== 'abandoned' && options.resume !== true) throw runKilled(runId, run.ticket);
  const stoppedAndResumable = !isPhase(run.status) && !isFinal(run.status);
  const forward = legalTargets(run.status, stoppedAndResumable ? openRunHistory(context.reader, runId).phaseLeft(run.status) : undefined, run.flow);
  const targets: readonly RunStatus[] = options.nextPart === true && run.status === 'reviewing' ? ['building', ...forward] : forward;
  if (!targets.includes(to)) {
    throw illegal(runId, run.status, to, targets);
  }
  if (to === 'passed') {
    const folder = openRunFolder(context.env, { repo: run.repo, ticket: run.ticket }).run(runId).path;
    if (!canPassFromReport(folder)) {
      throw cannotPass(runId, folder);
    }
    if (run.flow === 'A') {
      if (!approvingReview(context, runId)) throw cannotPass(runId, folder, 'review');
      if (!draftPrs(context.reader, runId).complete) throw cannotPass(runId, folder, 'draft_pr');
    }
  }
  context.log.updateRunStatus(runId, to, isPhase(to) ? undefined : isoNow(context), run.status !== 'killed' && to !== 'killed');
  context.log.appendEvent({ run_id: runId, type: EVENT_TYPE, status: to, payload: { from: run.status, to } });
}
