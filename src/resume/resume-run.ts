import { existsSync } from 'node:fs';

import type { Budget } from '../cost/budget.js';
import { NON_RESUMABLE_RUN_STATUSES } from '../event-log/schema.js';
import { stopRunProcesses } from '../kill/kill-run.js';
import { refused, type FactoryError } from '../platform/errors.js';
import type { BrowserDriver } from '../ports/browser-session.js';
import { readLoginWindow } from '../ports/login-window.js';
import type { ProcessTable } from '../ports/process-table.js';
import { saveSession } from '../ports/saved-session.js';
import type { Spawner } from '../ports/spawner.js';
import { openRunFolder } from '../run-folder/folder.js';
import { writeProgress } from '../run-folder/progress.js';
import type { ContinueOutcome } from '../run/build.js';
import { lastReviewApproved } from '../run/exploring.js';
import { stopOnInterruptedBreach } from '../run/interrupted-step.js';
import type { RunStatus } from '../run-state/context.js';
import { openPlanApproval } from '../run-state/approval.js';
import { openApprovedPlan } from '../run-state/approved-plan.js';
import { claimRun } from '../run-state/claim.js';
import { partText } from '../run-state/parts.js';
import { abandonThenPlan, pauseNext } from '../run-state/pre-approval-next.js';
import { refusalSuffix } from '../run-state/step-runner.js';
import { phasesOf, phaseToResume } from '../run-state/transition.js';
import type { Run } from '../session/run.js';
import { requireWorktree } from '../worktree/handle.js';
import { assertCanStart, claimPaths } from '../worktree/start.js';

export interface ResumeRunOptions {
  spawner: Spawner;
  processTable: ProcessTable;
  budget: Budget;
  /** `--from <step>`: re-run this step and the later ones. */
  from?: string;
  /** `--cap +$N`: dollars added to `runs.cap_usd_effective`. Absent means the cap is not raised. */
  capIncrementUsd?: number;
  /** `--minutes +N`: whole minutes added to the wall-clock allowance. Absent means it is not raised. */
  minutesIncrement?: number;
  /** Where a login window of the run may be open for the app at `url`. Absent: its login is not saved. */
  login?: { driver: BrowserDriver; url: string };
  /** The pipeline, entered once everything is checked and the run is back in the phase it left. */
  continue: (ready: ResumeContinueReady) => Promise<ContinueOutcome>;
}

interface ResumeContinueReady {
  /** The phase to enter. This is the phase the run left, or the later phase named by `--from`. */
  phase: RunStatus;
  rerun: readonly string[];
}

/** Shared with cli/resume.ts. where is the ticket key at the call. */
export const resumeNotFound = {
  lead: 'running-or-stopped',
  did: 'started',
  next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
} as const;

// SAFETY: phasesOf returns a tuple of RunStatus values; widening it only lets indexOf accept any RunStatus.
const phaseIndex = (flow: string, phase: RunStatus): number => (phasesOf(flow) as readonly RunStatus[]).indexOf(phase);

/** A `--from` step id. Checked before phase names, so `build` reruns only that step. */
function fromStep(from: string): { phase: RunStatus; rerun: readonly string[] } | undefined {
  if (from === 'write_tests') return { phase: 'building', rerun: ['write_tests', 'build'] };
  if (from === 'build') return { phase: 'building', rerun: ['build'] };
  if (from === 'explore') return { phase: 'reviewing', rerun: ['explore'] };
  return undefined;
}

/** A `--from` phase name or short name. */
function fromPhaseName(from: string): RunStatus | undefined {
  if (from === 'plan' || from === 'planning') return 'planning';
  if (from === 'building') return 'building';
  if (from === 'gate' || from === 'gating') return 'gating';
  if (from === 'verify' || from === 'verifying') return 'verifying';
  if (from === 'review' || from === 'reviewing') return 'reviewing';
  if (from === 'opening_pr') return 'opening_pr';
  if (from === 'reproducing') return 'reproducing';
  return undefined;
}

function resolveFrom(from: string): { phase: RunStatus; stepId: string | undefined; rerun: readonly string[] } | undefined {
  const step = fromStep(from);
  if (step !== undefined) return { phase: step.phase, stepId: from, rerun: step.rerun };
  const phase = fromPhaseName(from);
  if (phase === undefined) return undefined;
  // `review` keeps a run that stopped in the explorer from going on there.
  const rerun = phase === 'building' ? ['write_tests', 'build'] : phase === 'reviewing' ? ['review'] : [];
  // Saved in the `resumed` event, so that `explorerStarted` still knows of a review that a stop kept from ending.
  return { phase, stepId: phase === 'reviewing' ? 'review' : undefined, rerun };
}

function unknownFrom(from: string): FactoryError {
  return refused({
    code: 'step_unknown',
    message: `There is no step "${from}" in this pipeline.`,
    where: '--from',
    next: 'Pass one of the steps (write_tests, build, explore) or a phase (reproducing, building, gating, verifying, reviewing, opening_pr).',
  });
}

/**
 * Continues a stopped run of `repo` and `ticket` from its checkpoints, in its existing worktree.
 *
 * Refused (exit 2) before anything is changed: no such run, a run that is `passed`, `approved`, `refused`, `breach` or `abandoned`,
 * a flow C run (`refine_not_resumable`), a run still in `preflight`, `routing` or `planning`, or a stop that left `preflight` or `routing` (`plan_not_started`), an unknown `from`, a `from` in a phase the run already left, `from` as `explore` when the last review did not approve (`review_not_approved`), `from` as `explore` or `opening_pr` before the last plan part has an approved review (`parts_unfinished`), a missing worktree, a missing approval, allowed paths that a building run holds (`worktree_overlap`) or two other building runs (`worktree_busy`), or a
 * run whose spend already reaches its dollar cap (unless `capIncrementUsd` lifts it), a `timeout` run resumed
 * without `minutesIncrement` (`minutes_required`; `capIncrementUsd` does not count), and a `minutesIncrement`
 * that still leaves the active time at or over the wall-clock cap (`minutes_reached`).
 *
 * Then, in order: the login in an open login window is saved (`login`); process rows still open for the run are stopped (`termTree`, then `killTree`) and ended; a step
 * that a crash left unchecked is checked against its write scope, and a forbidden edit ends the run as `breach`; the
 * run goes back to the phase it left through `transition`; `runs.base_commit` becomes the worktree HEAD; the
 * cap is raised by `capIncrementUsd`; the wall-clock allowance by `minutesIncrement` (stored as `minutes_added`).
 * Then `continue` runs the pipeline from the phase the run left, or from the later one `from` names.
 * The approval hash is checked on every resume, including one that already reached `building`.
 *
 * A run that stopped in `planning` and has a `plan.md` was being revised. `continue` puts it back to `awaiting_approval`
 * and starts no worker, so this needs no approval, no raise, and ignores `from`.
 */
export async function resumeRun(run: Run, input: ResumeRunOptions): Promise<ContinueOutcome> {
  const { spawner, processTable, budget, from } = input;
  const context = run.context;
  const { repo, ticket, runId } = run;
  const previousStatus = run.status();
  // SAFETY: NON_RESUMABLE_RUN_STATUSES is a tuple of RunStatus values, so widening it to readonly RunStatus[] only lets includes accept any RunStatus.
  const nonResumable = (NON_RESUMABLE_RUN_STATUSES as readonly RunStatus[]).includes(previousStatus);
  if (nonResumable) {
    throw refused({
      code: 'run_not_resumable',
      message: `Run ${runId} of ${ticket} is ${previousStatus}, so it cannot be resumed. Nothing was started.`,
      where: `runs.status (${runId})`,
      next: `A ${previousStatus} run is final. Start a new run for the ticket instead.`,
    });
  }
  if (run.flow === 'C') {
    const left = phaseToResume(context, runId);
    const waits = left === 'awaiting_mockup_approval' || left === 'changes_requested';
    throw refused({
      code: 'refine_not_resumable',
      message: `Run ${runId} of ${ticket} is a refinement (${previousStatus}), so it has no build to continue. Nothing was started.`,
      where: `runs.status (${runId})`,
      next: waits
        ? `${pauseNext(ticket)} --changes also takes --cap and --minutes.`
        : `Abandon it with factory abandon ${ticket}, then run factory refine ${ticket} again.`,
      nextCommand: waits ? undefined : `factory abandon ${ticket}`,
    });
  }

  const named = from === undefined ? undefined : resolveFrom(from);
  if (from !== undefined && named === undefined) throw unknownFrom(from);

  const left = phaseToResume(context, runId);
  if (left === undefined) {
    throw refused({
      code: 'phase_unknown',
      message: `Run ${runId} of ${ticket} is ${previousStatus}, and the event log does not say which phase it left. Nothing was started.`,
      where: `runs.status (${runId})`,
      next: abandonThenPlan(ticket).next,
      nextCommand: `factory abandon ${ticket}`,
    });
  }
  const fromPhase = named?.phase;
  if (fromPhase !== undefined && phaseIndex(run.flow, fromPhase) < phaseIndex(run.flow, left)) {
    throw refused({
      code: 'from_behind',
      message: `${from} belongs to ${fromPhase}, but run ${runId} is already past it (${left}). A run only goes forward.`,
      where: '--from',
      next: `Pass a step of ${left} or a later phase.`,
    });
  }
  const hasPlan = existsSync(openRunFolder(context.env, { repo, ticket }).run(runId).plan.path);
  const stoppedRevise = left === 'planning' && hasPlan;
  if (previousStatus === 'preflight' || previousStatus === 'routing' || (previousStatus === 'planning' && !hasPlan)) {
    throw refused({
      code: 'plan_not_started',
      message: `Run ${runId} of ${ticket} is ${previousStatus} and has no plan to resume. Nothing was started.`,
      where: `runs.status (${runId})`,
      next: abandonThenPlan(ticket).next,
      nextCommand: `factory abandon ${ticket}`,
    });
  }
  if (left === 'preflight' || left === 'routing') {
    throw refused({
      code: 'plan_not_started',
      message: `Run ${runId} of ${ticket} stopped in ${left} and has no plan to resume. Nothing was started.`,
      where: `runs.status (${runId})`,
      next: abandonThenPlan(ticket).next,
      nextCommand: `factory abandon ${ticket}`,
    });
  }
  if (left !== 'planning') openPlanApproval(run).assertCurrent();
  if (from === 'explore' && !stoppedRevise && !lastReviewApproved(run)) {
    throw refused({
      code: 'review_not_approved',
      message: `The last review of run ${runId} did not approve the change, so the explorer cannot start. Nothing was started.`,
      where: '--from',
      next: `Run factory resume ${ticket}. The explorer starts once the review approves.`,
      nextCommand: `factory resume ${ticket}`,
    });
  }
  if ((from === 'explore' || from === 'opening_pr') && !stoppedRevise && left !== 'planning' && openApprovedPlan(run).parts.length > 1) {
    const part = run.part();
    if (part === undefined || part.part < part.total || !lastReviewApproved(run)) {
      throw refused({
        code: 'parts_unfinished',
        message: `${from} comes after the last part of the plan, and run ${runId} is ${part === undefined ? 'before the first one' : `in ${partText(part)}`}. Nothing was started.`,
        where: '--from',
        next: `Run factory resume ${ticket}. It goes on with the current part, then with the ones after it.`,
        nextCommand: `factory resume ${ticket}`,
      });
    }
  }
  if (previousStatus === 'timeout' && input.minutesIncrement === undefined && !stoppedRevise) {
    throw refused({
      code: 'minutes_required',
      message: `Run ${runId} stopped as timeout.${refusalSuffix(context.reader, runId)} Resuming it needs an explicit wall-clock raise. Nothing was started.`,
      where: '--minutes',
      next: `Raise the wall-clock cap explicitly, for example: factory resume ${ticket} --minutes +15.`,
    });
  }
  const raises = input.capIncrementUsd !== undefined || input.minutesIncrement !== undefined;
  const newCap = stoppedRevise && !raises ? undefined : budget.raise({ usd: input.capIncrementUsd, minutes: input.minutesIncrement });
  const entryPhase = stoppedRevise ? left : (fromPhase ?? left);
  const resumedStep = stoppedRevise ? null : (named?.stepId ?? null);
  const tree = requireWorktree(context, runId, ticket);
  const head = tree.head(ticket);

  // Read again from the plan, because a stopped run holds no files. A run back in `awaiting_approval` claims them as its build starts.
  const paths = left === 'planning' ? undefined : openApprovedPlan(run).allowedPaths;
  if (paths !== undefined) assertCanStart({ reader: context.reader, runId, allowedPaths: paths });

  await claimRun(run, processTable);

  // Everything is checked. Read the login first, because stopping the window removes its profile.
  const login = input.login && (await readLoginWindow({ env: context.env, deps: context.deps, runId, ...input.login }));
  if (login !== undefined) saveSession(context.env, repo, login);
  // Then stop what the crashed or killed attempt left running.
  const stopped = await stopRunProcesses({ ...context, runId, spawner, processTable });
  stopOnInterruptedBreach(run, { left, worktree: tree.path });
  if (paths === undefined || left === 'awaiting_approval') run.transition(left, { resume: true });
  else claimPaths(run, paths, left, { resume: true });
  context.log.updateRunBaseCommit(runId, head);
  if (newCap !== undefined) context.log.updateRunCap(runId, newCap);
  context.log.appendEvent({
    run_id: runId,
    type: 'resumed',
    payload: {
      from: previousStatus,
      step: resumedStep,
      base_commit: head,
      cap_usd_effective: newCap ?? null,
      processes: stopped.processes,
      minutes_added: input.minutesIncrement ?? null,
    },
  });

  if (left !== 'planning') {
    writeProgress({
      env: context.env,
      repo,
      ticket,
      runId,
      progress: { currentStep: resumedStep ?? entryPhase, doneSteps: [], lastResult: `resumed from ${previousStatus}` },
    });
  }
  return input.continue({ phase: entryPhase, rerun: named?.rerun ?? [] });
}
