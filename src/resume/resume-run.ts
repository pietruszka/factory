import { existsSync } from 'node:fs';

import { MINUTE_MS, spentUsdOf, wallClock, type WallClock } from '../cost/caps.js';
import { formatUsd } from '../cost/format.js';
import type { CostOptions } from '../cost/types.js';
import { NON_RESUMABLE_RUN_STATUSES } from '../event-log/schema.js';
import { stopRunProcesses } from '../kill/kill-run.js';
import { refused, type FactoryError } from '../platform/errors.js';
import { jsonNumber, jsonText } from '../platform/json.js';
import type { ProcessTable } from '../ports/process-table.js';
import type { Spawner } from '../ports/spawner.js';
import { writeProgress } from '../run-folder/progress.js';
import type { OpenedPullRequest } from '../run/opening-pr.js';
import { readRun, type RunStateContext, type RunStatus } from '../run-state/context.js';
import { findLatestRun } from '../run-state/find-run.js';
import { assertApprovalCurrent } from '../run-state/approval.js';
import { isStepDone, runSteps, type StepSpec } from '../run-state/step-runner.js';
import { PHASES, phaseToResume, transition } from '../run-state/transition.js';
import { runGit } from '../worktree/git.js';
import { recordedWorktree } from '../worktree/recorded.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';

/** The steps of one phase, in order. */
export interface ResumeStage {
  phase: RunStatus;
  steps: readonly StepSpec[];
}

interface ResumeRunBase extends RunStateContext {
  runtime: WorkerRuntime;
  spawner: Spawner;
  processTable: ProcessTable;
  repo: string;
  ticket: string;
  cost: CostOptions;
  /** `--from <step>`: re-run this step and the later ones. */
  from?: string;
  /** `--cap +$N`: dollars added to `runs.cap_usd_effective`. Absent means the cap is not raised. */
  capIncrementUsd?: number;
  /** `--minutes +N`: whole minutes added to the wall-clock allowance. Absent means it is not raised. */
  minutesIncrement?: number;
}

export interface ResumeRunOptions extends ResumeRunBase {
  /** The phases and steps of an injected pipeline. */
  stages: readonly ResumeStage[];
}

export interface ResumeContinueOptions extends ResumeRunBase {
  /** The real pipeline, entered after the preamble. */
  continue: (ready: ResumeContinueReady) => Promise<OpenedPullRequest>;
}

interface ResumeContinueReady {
  runId: string;
  previousStatus: RunStatus;
  /** The phase to enter. This is the phase the run left, or the later phase named by `--from`. */
  phase: RunStatus;
  worktree: string;
  rerun: readonly string[];
}

export interface ResumeRunOutcome {
  runId: string;
  /** The status the run had before the resume. */
  previousStatus: RunStatus;
  status: RunStatus;
  /** Ids of the steps that were started, in order. */
  ran: readonly string[];
  /** Ids of the steps that already had a done checkpoint and were not started. */
  skipped: readonly string[];
}

/** Short names for `--from`, besides step ids and phase names. */
interface ShortName {
  readonly [name: string]: RunStatus;
}

const SHORT_NAMES: ShortName = {
  plan: 'planning',
  build: 'building',
  gate: 'gating',
  verify: 'verifying',
  review: 'reviewing',
};

export const runNotFound = (repo: string, ticket: string): FactoryError =>
  refused({
    code: 'run_not_found',
    message: `There is no running or stopped run for ${ticket} in ${repo}. Nothing was started.`,
    where: ticket,
    next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
  });

// SAFETY: PHASES is a tuple of RunStatus values; widening it to readonly RunStatus[] only lets indexOf accept any RunStatus.
const phaseIndex = (phase: RunStatus): number => (PHASES as readonly RunStatus[]).indexOf(phase);

interface Flat {
  stage: ResumeStage;
  spec: StepSpec;
}

/** Where `--from` points: the phase to start the re-run in and the ids of the steps to run again. */
interface FromTarget {
  phase: RunStatus;
  /** The step named, when `--from` is a step id. */
  stepId: string | undefined;
  redo: readonly string[];
}

/**
 * Resolves `--from`: a step id (that step and every later one), else a phase by its name or a short name (every
 * step of that phase and later ones; a phase with no work of its own is still a valid place to restart from).
 */
function findFrom(stages: readonly ResumeStage[], flat: readonly Flat[], from: string): FromTarget | undefined {
  const entry = flat.find((each) => each.spec.stepId === from);
  if (entry !== undefined) {
    return { phase: entry.stage.phase, stepId: from, redo: flat.slice(flat.indexOf(entry)).map((each) => each.spec.stepId) };
  }
  const stage = stages.find((each) => each.phase === from || each.phase === SHORT_NAMES[from]);
  if (stage === undefined) return undefined;
  const redo: string[] = [];
  for (const each of flat) {
    if (phaseIndex(each.stage.phase) >= phaseIndex(stage.phase)) redo.push(each.spec.stepId);
  }
  return { phase: stage.phase, stepId: undefined, redo };
}

function unknownFrom(from: string, stages: readonly ResumeStage[], flat: readonly Flat[]): FactoryError {
  return refused({
    code: 'step_unknown',
    message: `There is no step "${from}" in this pipeline.`,
    where: '--from',
    next: `Pass one of the steps (${flat.map((entry) => entry.spec.stepId).join(', ')}) or a phase (${stages.map((stage) => stage.phase).join(', ')}).`,
  });
}

/** A real `--from` step id. Checked before phase names, so `build` reruns only that step. */
function realStep(from: string): { phase: RunStatus; rerun: readonly string[] } | undefined {
  if (from === 'write_tests') return { phase: 'building', rerun: ['write_tests', 'build'] };
  if (from === 'build') return { phase: 'building', rerun: ['build'] };
  return undefined;
}

/** A real `--from` phase name or short name. */
function realPhase(from: string): RunStatus | undefined {
  if (from === 'plan' || from === 'planning') return 'planning';
  if (from === 'building') return 'building';
  if (from === 'gate' || from === 'gating') return 'gating';
  if (from === 'verify' || from === 'verifying') return 'verifying';
  if (from === 'review' || from === 'reviewing') return 'reviewing';
  if (from === 'opening_pr') return 'opening_pr';
  return undefined;
}

function resolveRealFrom(from: string): { phase: RunStatus; stepId: string | undefined; rerun: readonly string[] } | undefined {
  const step = realStep(from);
  if (step !== undefined) return { phase: step.phase, stepId: from, rerun: step.rerun };
  const phase = realPhase(from);
  if (phase === undefined) return undefined;
  return { phase, stepId: undefined, rerun: phase === 'building' ? ['write_tests', 'build'] : [] };
}

function unknownReal(from: string): FactoryError {
  return refused({
    code: 'step_unknown',
    message: `There is no step "${from}" in this pipeline.`,
    where: '--from',
    next: 'Pass one of the steps (write_tests, build) or a phase (building, gating, verifying, reviewing, opening_pr).',
  });
}

/** The cap after `--cap`, refusing a run whose spend already reaches it. Nothing is written here. */
function capAfter(options: ResumeRunBase, runId: string): number | undefined {
  const { reader, capIncrementUsd, ticket } = options;
  const stored = reader.query('SELECT cap_usd_effective AS cap FROM runs WHERE run_id = ?', runId)[0]?.cap;
  const parsedCap = jsonNumber.safeParse(stored);
  const current = parsedCap.success ? parsedCap.data : undefined;
  const raised = capIncrementUsd === undefined ? current : Math.round(((current ?? 0) + capIncrementUsd) * 1e6) / 1e6;
  const spent = spentUsdOf(reader, runId);
  if (raised !== undefined && spent >= raised) {
    throw refused({
      code: 'cap_reached',
      message: `Run ${runId} has spent ${formatUsd(spent)} and its dollar cap is ${formatUsd(raised)}${capIncrementUsd === undefined ? '' : ` after adding ${formatUsd(capIncrementUsd)}`}, so it would stop at once. Nothing was started.`,
      where: 'cap_usd_effective',
      next: `Raise the cap explicitly, for example: factory resume ${ticket} --cap '+$${Math.ceil(spent - raised) + 1}'.`,
    });
  }
  return capIncrementUsd === undefined ? undefined : raised;
}

/** Refuses a `--minutes` raise that would still leave the active time at or over the wall-clock cap. Nothing is written here. */
function checkMinutes(options: ResumeRunBase, runId: string): void {
  const { minutesIncrement, ticket, cost } = options;
  if (minutesIncrement === undefined) return;
  const clock: WallClock = wallClock({ deps: options.deps, reader: options.reader, runId });
  const granted = cost.minutes + clock.addedMinutes;
  const proposed = granted + minutesIncrement;
  if (clock.elapsedMs >= proposed * MINUTE_MS) {
    const used = Math.floor(clock.elapsedMs / MINUTE_MS);
    throw refused({
      code: 'minutes_reached',
      message: `Run ${runId} has used ${used} min of active time and its wall-clock cap would be ${proposed} min after adding ${minutesIncrement} min, so it would stop at once. Nothing was started.`,
      where: '--minutes',
      next: `Raise the wall-clock cap explicitly, for example: factory resume ${ticket} --minutes +${used + 1 - granted}.`,
    });
  }
}

/** The HEAD of the recorded worktree. Refuses a missing event or a folder that is gone: resume never creates one. */
function worktreeHead(env: NodeJS.ProcessEnv, reader: ResumeRunBase['reader'], runId: string, ticket: string) {
  const path = recordedWorktree(reader, runId);
  if (path === undefined) {
    throw refused({
      code: 'worktree_missing',
      message: `Run ${runId} of ${ticket} has no recorded worktree. Nothing was started.`,
      where: runId,
      next: `Start a run with factory plan ${ticket}.`,
    });
  }
  const head = existsSync(path) ? runGit(env, path, ['rev-parse', 'HEAD'], { profile: 'user' }) : undefined;
  if (!head?.ok || head.stdout === '') {
    throw refused({
      code: 'worktree_missing',
      message: `The worktree ${path} of ${ticket} is missing or is not a git checkout, and resume does not create one.`,
      where: path,
      next: 'Restore the worktree, or start a new run for the ticket.',
    });
  }
  return { path, head: head.stdout };
}

/** Moves the run forward through the phases without work, up to and including `target`. */
function advanceTo(context: RunStateContext, runId: string, target: RunStatus): void {
  // SAFETY: the runs row for runId was written by transition with a RunStatus, so its status column is one of that union.
  const current = String(context.reader.query('SELECT status FROM runs WHERE run_id = ?', runId)[0]?.status) as RunStatus;
  for (const phase of PHASES.slice(phaseIndex(current) + 1, phaseIndex(target) + 1)) {
    transition(context, runId, phase);
  }
}

/**
 * The stored CLI session id to resume: the latest one of this step, else the latest one of any step of the
 * same role (the role's last attempt).
 */
const latestSessionId = ({ reader }: RunStateContext, runId: string, spec: StepSpec): string | undefined => {
  const lookup = (where: string, order: string, param: string): string | undefined => {
    const id = reader.query(
      `SELECT cli_session_id AS id FROM steps WHERE run_id = ? AND ${where} AND cli_session_id IS NOT NULL ORDER BY ${order} LIMIT 1`,
      runId,
      param,
    )[0]?.id;
    return jsonText.safeParse(id).data;
  };
  return lookup('step = ?', 'attempt DESC', spec.stepId) ?? lookup('role = ?', 'rowid DESC', spec.role);
};

/**
 * Continues a stopped run of `repo` and `ticket` from its checkpoints, in its existing worktree.
 *
 * Refused (exit 2) before anything is changed: no such run, a run that is `passed`, `refused`, `breach` or `abandoned`,
 * a run still in `preflight`, `routing` or `planning` (`plan_not_started`), an unknown `from`, a `from` in a phase the run already left, a missing worktree, a missing approval, or a
 * run whose spend already reaches its dollar cap (unless `capIncrementUsd` lifts it), a `timeout` run resumed
 * without `minutesIncrement` (`minutes_required`; `capIncrementUsd` does not count), and a `minutesIncrement`
 * that still leaves the active time at or over the wall-clock cap (`minutes_reached`).
 *
 * Then, in order: process rows still open for the run are stopped (`termTree`, then `killTree`) and ended; the
 * run goes back to the phase it left through `transition`; `runs.base_commit` becomes the worktree HEAD; the
 * cap is raised by `capIncrementUsd`; the wall-clock allowance by `minutesIncrement` (stored as `minutes_added`). Steps with a done checkpoint are skipped, any other step gets a new
 * attempt that resumes the CLI session an earlier attempt stored. `from` and later steps run again. Cost is
 * summed with earlier attempts. The progress section of `plan.md` is updated as steps finish.
 * The approval hash is checked on every resume, including one that already reached `building`.
 * With `continue` and no `stages`, that callback runs the real pipeline from the phase the run left. With `stages`, the
 * injected steps run and the run stays in the last phase they reach.
 */
export async function resumeRun(options: ResumeContinueOptions): Promise<OpenedPullRequest>;
export async function resumeRun(options: ResumeRunOptions): Promise<ResumeRunOutcome>;
export async function resumeRun(options: ResumeRunOptions | ResumeContinueOptions): Promise<ResumeRunOutcome | OpenedPullRequest> {
  const { runtime, spawner, processTable, repo, ticket, cost, from } = options;
  const real = !('stages' in options);
  const stages = 'stages' in options ? options.stages : [];
  const next = 'continue' in options ? options.continue : undefined;
  const context: RunStateContext = { env: options.env, deps: options.deps, log: options.log, reader: options.reader };
  const run = findLatestRun(context.reader, repo, ticket);
  if (run === undefined) throw runNotFound(repo, ticket);
  const { runId, status: previousStatus } = run;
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
  if (real && next === undefined) throw new Error('resumeRun needs stages or a continue callback.');

  const flat: Flat[] = stages.flatMap((stage) => stage.steps.map((spec) => ({ stage, spec })));
  const named = real && from !== undefined ? resolveRealFrom(from) : undefined;
  if (real && from !== undefined && named === undefined) throw unknownReal(from);
  const first = real || from === undefined ? undefined : findFrom(stages, flat, from);
  if (!real && from !== undefined && first === undefined) throw unknownFrom(from, stages, flat);
  const rerun = real ? (named?.rerun ?? []) : (first?.redo ?? []);

  const left = phaseToResume(context, runId);
  const pending = (id: string): boolean => !isStepDone(context, runId, id);
  const startPhase = real
    ? left
    : (left ?? (flat.find((entry) => pending(entry.spec.stepId) || rerun.includes(entry.spec.stepId))?.stage ?? stages[0])?.phase);
  if (startPhase === undefined) throw new Error(real ? 'resumeRun needs a phase to resume.' : 'resumeRun needs at least one stage.');
  const fromPhase = real ? named?.phase : first?.phase;
  if (fromPhase !== undefined && phaseIndex(fromPhase) < phaseIndex(startPhase)) {
    throw refused({
      code: 'from_behind',
      message: `${from} belongs to ${fromPhase}, but run ${runId} is already past it (${startPhase}). A run only goes forward.`,
      where: '--from',
      next: `Pass a step of ${startPhase} or a later phase.`,
    });
  }
  const entryPhase = fromPhase ?? startPhase;
  const resumedStep = real ? (named?.stepId ?? null) : (first?.stepId ?? null);
  if (previousStatus === 'preflight' || previousStatus === 'routing' || previousStatus === 'planning') {
    throw refused({
      code: 'plan_not_started',
      message: `Run ${runId} of ${ticket} is ${previousStatus} and has no plan to resume. Nothing was started.`,
      where: `runs.status (${runId})`,
      next: `Abandon it with factory abandon ${ticket}, then start again with factory plan ${ticket}.`,
      nextCommand: `factory abandon ${ticket}`,
    });
  }
  assertApprovalCurrent({ env: context.env, reader: context.reader, repo, ticket, runId });
  if (previousStatus === 'timeout' && options.minutesIncrement === undefined) {
    throw refused({
      code: 'minutes_required',
      message: `Run ${runId} stopped as timeout. Resuming it needs an explicit wall-clock raise. Nothing was started.`,
      where: '--minutes',
      next: `Raise the wall-clock cap explicitly, for example: factory resume ${ticket} --minutes +15.`,
    });
  }
  const newCap = capAfter(options, runId);
  checkMinutes(options, runId);
  const worktree = worktreeHead(context.env, context.reader, runId, ticket);

  // Everything is checked. First stop what the crashed or killed attempt left running.
  const stopped = await stopRunProcesses({ ...context, runId, spawner, processTable });
  for (const row of stopped.rows) context.log.endProcess(row.id);
  transition(context, runId, startPhase);
  context.log.updateRunBaseCommit(runId, worktree.head);
  if (newCap !== undefined) context.log.updateRunCap(runId, newCap);
  context.log.appendEvent({
    run_id: runId,
    type: 'resumed',
    payload: {
      from: previousStatus,
      step: resumedStep,
      base_commit: worktree.head,
      cap_usd_effective: newCap ?? null,
      processes: stopped.processes,
      minutes_added: options.minutesIncrement ?? null,
    },
  });

  const redoPending = new Set(rerun);
  const progress = (lastResult: string): void => {
    const done: string[] = [];
    for (const entry of flat) {
      const id = entry.spec.stepId;
      if (isStepDone(context, runId, id) && !redoPending.has(id)) done.push(id);
    }
    const current = flat.find((entry) => !done.includes(entry.spec.stepId))?.spec.stepId ?? 'none';
    writeProgress({ env: context.env, repo, ticket, progress: { currentStep: current, doneSteps: done, lastResult } });
  };
  if (real && next !== undefined) {
    writeProgress({
      env: context.env,
      repo,
      ticket,
      progress: { currentStep: resumedStep ?? entryPhase, doneSteps: [], lastResult: `resumed from ${previousStatus}` },
    });
    return next({ runId, previousStatus, phase: entryPhase, worktree: worktree.path, rerun });
  }
  progress(`resumed from ${previousStatus}`);

  const ran: string[] = [];
  const skipped: string[] = [];
  const outcome = (status: RunStatus): ResumeRunOutcome => ({ runId, previousStatus, status, ran, skipped });
  for (const stage of stages.filter((each) => phaseIndex(each.phase) >= phaseIndex(startPhase))) {
    advanceTo(context, runId, stage.phase);
    for (const spec of stage.steps) {
      const resumeSessionId = latestSessionId(context, runId, spec);
      const stepOutcome = await runSteps({
        ...context,
        runtime,
        runId,
        phase: stage.phase,
        cwd: worktree.path,
        steps: [resumeSessionId === undefined || !runtime.capabilities().resume ? spec : { ...spec, resumeSessionId }],
        cost,
        rerun,
      });
      ran.push(...stepOutcome.ran);
      skipped.push(...stepOutcome.skipped);
      redoPending.delete(spec.stepId);
      progress(`${spec.stepId}: ${stepOutcome.ran.length === 0 ? 'already done' : stepOutcome.status === stage.phase ? 'done' : stepOutcome.status}`);
      if (stepOutcome.status !== stage.phase) return outcome(stepOutcome.status);
    }
  }
  const status = readRun(context, runId).status;
  progress(`run ${status}`);
  return outcome(status);
}
