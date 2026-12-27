import { readPayload } from '../event-log/payloads.js';
import { ALL_PHASES, NON_RESUMABLE_RUN_STATUSES, phasesOf } from '../event-log/schema.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { openRunFolder } from '../run-folder/folder.js';
import { canPassFromReport } from '../run-folder/report.js';
import { isoNow, readRun, type RunStateContext, type RunStatus } from './context.js';

export { ALL_PHASES, phasesOf };

/** Statuses a run can stop in from any phase. */
const STOP_STATUSES = [
  'refused',
  'config_drift',
  'needs_human',
  'cannot_reproduce',
  'budget',
  'timeout',
  'cost_missing',
  'breach',
  'killed',
  'interrupted',
  'abandoned',
] as const satisfies readonly RunStatus[];

const EVENT_TYPE = 'run_status';

function isPhase(status: RunStatus): boolean {
  // SAFETY: ALL_PHASES is a tuple of RunStatus values, so widening it to readonly RunStatus[] only lets includes accept any RunStatus.
  return (ALL_PHASES as readonly RunStatus[]).includes(status);
}

function isFinal(status: RunStatus): boolean {
  // SAFETY: NON_RESUMABLE_RUN_STATUSES is a tuple of RunStatus values, so widening it to readonly RunStatus[] only lets includes accept any RunStatus.
  return (NON_RESUMABLE_RUN_STATUSES as readonly RunStatus[]).includes(status);
}

/** The phase a stopped run left, from the last status event; undefined when the status was not written by `transition`. */
function phaseLeft(context: RunStateContext, runId: string, status: RunStatus): RunStatus | undefined {
  const last = context.reader.query(
    'SELECT status, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
    runId,
    EVENT_TYPE,
  )[0];
  if (last?.status !== status || !jsonText.safeParse(last.payload_json).success) {
    return undefined;
  }
  const from = readPayload(last, 'run_status').from;
  return isPhase(from) ? from : undefined;
}

/**
 * The phase a run goes back to when it is resumed: its own status when it sits in a phase, the phase it left
 * when it stopped, and undefined when that is not known (the stop was not written by `transition`).
 */
export function phaseToResume(context: RunStateContext, runId: string): RunStatus | undefined {
  const { status } = readRun(context, runId);
  return isPhase(status) ? status : phaseLeft(context, runId, status);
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

function hasDraftPr(context: RunStateContext, runId: string): boolean {
  return context.reader.query("SELECT id FROM events WHERE run_id = ? AND type = 'draft_pr' LIMIT 1", runId).length > 0;
}

/**
 * Moves a run to `to`. The only production writer of `runs.status`: it refuses an illegal move as
 * `illegal_transition` and leaves the stored status unchanged. `passed` also needs `canPassFromReport`.
 * Flow A also needs an approving `review` event and a `draft_pr` event. Moving to the status the run already has changes nothing.
 */
export function transition(context: RunStateContext, runId: string, to: RunStatus): void {
  const run = readRun(context, runId);
  if (run.status === to) {
    return;
  }
  const stoppedAndResumable = !isPhase(run.status) && !isFinal(run.status);
  const targets = legalTargets(run.status, stoppedAndResumable ? phaseLeft(context, runId, run.status) : undefined, run.flow);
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
      if (!hasDraftPr(context, runId)) throw cannotPass(runId, folder, 'draft_pr');
    }
  }
  context.log.updateRunStatus(runId, to, isPhase(to) ? undefined : isoNow(context));
  context.log.appendEvent({ run_id: runId, type: EVENT_TYPE, status: to, payload: { from: run.status, to } });
}
