import { existsSync, readFileSync } from 'node:fs';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import type { Config } from '../config/schema.js';
import type { CostOptions } from '../cost/types.js';
import { EVENT_PAYLOAD_SCHEMAS } from '../event-log/payloads.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import type { GateRunner } from '../gates/gate.js';
import { FactoryError, refused } from '../platform/errors.js';
import type { CodeHost } from '../ports/code-host.js';
import { builderPrompt, testsPrompt } from '../plan/builder-prompt.js';
import { testFile, validatePlan, type AcCheck, type PlanCriterion } from '../plan/contract.js';
import { readContextPack } from '../plan/context-pack.js';
import { writeEvidenceDiff } from '../run-folder/evidence.js';
import { openRunFolder } from '../run-folder/folder.js';
import type { RunStatus } from '../run-state/context.js';
import { isStepDone, runSteps, type RunStepsOutcome, type StepSpec } from '../run-state/step-runner.js';
import { PHASES, transition } from '../run-state/transition.js';
import { openWorktreeAt, requireWorktree } from '../worktree/handle.js';
import { type CommandRunner } from '../worktree/install.js';
import { assertCanStart } from '../worktree/start.js';
import { openWriteScope } from '../write-scope/guard.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';
import { runFrozenTests } from './frozen-tests.js';
import { runGating } from './gating.js';
import type { OpenedPullRequest } from './opening-pr.js';
import { runOpeningPr } from './opening-pr.js';
import { runReviewing } from './reviewing.js';
import { runVerifying } from './verifying.js';

interface RunBuildOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
  flow: string;
  checkout: string;
  codeHost: CodeHost;
  config: Config;
  runtime?: PlanCommandOptions['runtime'];
  model?: string;
  writeScope?: WriteScopeOptions;
  cost?: CostOptions;
  installRun: CommandRunner;
  gateRun: GateRunner;
  /** Step ids to start again even when their latest attempt is done. */
  rerun?: readonly string[];
}

export interface ContinueRunOptions extends RunBuildOptions {
  /** The phase to enter. The caller has already moved the run back to the phase it left. */
  phase: RunStatus;
}

interface LoadedPlan {
  planPath: string;
  packPath: string;
  criteria: PlanCriterion[];
  allowedPaths: string[];
  denyPaths: string[];
  checks: readonly AcCheck[];
  model: string;
  bindings: ReturnType<typeof plannerBindings>;
  worktree: string;
}

const EARLY_PHASES: readonly RunStatus[] = ['preflight', 'routing', 'planning'];

function evidenceNext(ticket: string): string {
  return `The build finished but evidence/diff.patch was not saved. The worktree keeps what the builder changed. Fix the cause, then run factory resume ${ticket}.`;
}

/** Writes `evidence/diff.patch` from the worktree. A failure stops the run `needs_human` as `evidence_diff_failed`. */
function saveEvidence(options: RunBuildOptions, worktree: string, writeScope: WriteScopeOptions): void {
  const { env, deps, log, reader, repo, ticket, runId } = options;
  const next = evidenceNext(ticket);
  const baseCommit = String(reader.query('SELECT base_commit FROM runs WHERE run_id = ?', runId)[0]?.base_commit);
  const indexPath = openWriteScope({ context: { env, deps, log, reader }, runId }, writeScope).tempFile('evidence.index');
  try {
    writeEvidenceDiff({
      env,
      repo,
      ticket,
      diff: openWorktreeAt({ env, deps, log, reader, runId }, worktree).diff({
        baseCommit,
        indexPath,
      }),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    transition({ env, deps, log, reader }, runId, 'needs_human');
    log.appendEvent({ run_id: runId, type: 'run_stop', status: 'needs_human', payload: { next } });
    throw new FactoryError({
      code: 'evidence_diff_failed',
      message: `The build of ${ticket} finished but its diff could not be saved: ${cause}`,
      where: 'evidence/diff.patch',
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }
}

function buildStopped(ticket: string, outcome: RunStepsOutcome): never {
  const detail =
    outcome.status === 'needs_human' && outcome.stop !== undefined && outcome.stop.rawText !== ''
      ? ` ${outcome.stop.stepId} (${outcome.stop.model}): ${outcome.stop.rawText}`
      : '';
  throw new FactoryError({
    code: outcome.status === 'breach' ? 'build_breach' : 'build_stopped',
    message: `The build step for ${ticket} stopped as ${outcome.status}.${detail}`,
    where: 'build',
    next: `Check the run with \`factory status ${ticket}\`.`,
    nextCommand: `factory status ${ticket}`,
    exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
  });
}

/** A successful install is already recorded, so `installWorktree` would refuse a second one. */
function alreadyInstalled(reader: EventLogReadOnly, runId: string, path: string): boolean {
  return (
    reader.query(
      `SELECT 1 AS ok FROM events
        WHERE run_id = ? AND type = 'worktree_install' AND status = 'ok'
          AND json_extract(payload_json, '$.path') = ?
        LIMIT 1`,
      runId,
      path,
    ).length > 0
  );
}

function frozenRecordInvalid(ticket: string): never {
  throw refused({
    code: 'frozen_record_invalid',
    message: `The frozen-tests record for ${ticket} cannot be read.`,
    where: 'frozen-tests.json',
    next: 'The record is not valid. Inspect the run folder.',
    nextCommand: `factory status ${ticket}`,
  });
}

/** Paths already frozen. No file means the plan had no test check. A bad file is `frozen_record_invalid`. */
function readFrozenPaths(env: NodeJS.ProcessEnv, repo: string, ticket: string): readonly string[] {
  const path = openRunFolder(env, { repo, ticket }).frozenTests.path;
  if (!existsSync(path)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return frozenRecordInvalid(ticket);
  }
  const result = EVENT_PAYLOAD_SCHEMAS.frozen_tests.safeParse(parsed);
  if (!result.success) return frozenRecordInvalid(ticket);
  return result.data.files.map((file) => file.path);
}

function phaseIndex(phase: RunStatus): number {
  // SAFETY: PHASES is a tuple of RunStatus values; widening it to readonly RunStatus[] only lets indexOf accept any RunStatus.
  return (PHASES as readonly RunStatus[]).indexOf(phase);
}

/** Moves the run forward through the phases up to and including `target`. */
function advanceTo(options: RunBuildOptions, target: RunStatus): void {
  const context = { env: options.env, deps: options.deps, log: options.log, reader: options.reader };
  // SAFETY: the runs row for runId was written by transition with a RunStatus, so its status column is one of that union.
  const current = String(options.reader.query('SELECT status FROM runs WHERE run_id = ?', options.runId)[0]?.status) as RunStatus;
  const from = phaseIndex(current);
  const to = phaseIndex(target);
  if (from < 0 || to < from) return;
  for (const phase of PHASES.slice(from + 1, to + 1)) transition(context, options.runId, phase);
}

function loadApproved(options: RunBuildOptions): LoadedPlan {
  const { env, deps, log, repo, ticket, runId, flow, config } = options;
  const folder = openRunFolder(env, { repo, ticket });
  const pack = readContextPack({ env, repo, ticket });
  if (pack === undefined) {
    throw refused({
      code: 'pack_missing',
      message: `Run ${runId} has no readable context pack, so the plan cannot be checked.`,
      where: folder.pack.path,
      next: `Run \`factory plan ${ticket}\` again.`,
      nextCommand: `factory plan ${ticket}`,
    });
  }
  const planPath = folder.plan.path;
  const verdict = validatePlan({
    markdown: readFileSync(planPath, 'utf8'),
    criteria: pack.criteria,
    protectedGlobs: pack.protectedGlobs,
  });
  if (!verdict.ok) {
    throw refused({
      code: 'plan_invalid',
      message: verdict.error,
      where: 'plan.md',
      next: `Fix plan.md, then run \`factory approve ${ticket}\` again.`,
      nextCommand: `factory approve ${ticket}`,
    });
  }
  return {
    planPath,
    packPath: pack.path,
    criteria: pack.criteria,
    allowedPaths: verdict.plan.allowed_paths,
    denyPaths: verdict.plan.deny_paths,
    checks: verdict.plan.ac_checks,
    model: plannerModel({ config, model: options.model, role: 'builder' }),
    bindings: plannerBindings({
      env,
      deps,
      config,
      flow,
      log,
      runtime: options.runtime,
      writeScope: options.writeScope,
      cost: options.cost,
    }),
    worktree: requireWorktree({ env, deps, log, reader: options.reader, config }, runId, ticket).path,
  };
}

function scopeWith(loaded: LoadedPlan, frozenPaths: readonly string[]): WriteScopeOptions {
  const { writeScope } = loaded.bindings;
  return {
    ...writeScope,
    config: { ...writeScope.config, protected_globs: [...writeScope.config.protected_globs, ...frozenPaths] },
  };
}

/**
 * A done `write_tests` is skipped by `runFrozenTests`, which also does not take `rerun`.
 * shortcut: an existing frozen-tests.json is reused after this rerun, so its hashes stay as they were; refresh the record when a rerun must refreeze.
 */
async function rerunWriteTests(options: RunBuildOptions, loaded: LoadedPlan): Promise<void> {
  if (!options.rerun?.includes('write_tests') || !isStepDone(options, options.runId, 'write_tests')) return;
  const tests = loaded.checks.flatMap((check) => {
    const path = testFile(check);
    return check.test !== undefined && path !== undefined ? [{ ac: check.ac, ref: check.test, path }] : [];
  });
  if (tests.length === 0) return;
  const paths = [...new Set(tests.map((item) => item.path))];
  const { writeScope } = loaded.bindings;
  const outcome = await runSteps({
    env: options.env,
    deps: options.deps,
    log: options.log,
    reader: options.reader,
    runtime: loaded.bindings.runtime,
    runId: options.runId,
    phase: 'building',
    cwd: loaded.worktree,
    writeScope: {
      ...writeScope,
      config: { ...writeScope.config, role_write_globs: { ...writeScope.config.role_write_globs, builder: paths } },
    },
    cost: loaded.bindings.cost,
    rerun: options.rerun,
    steps: [
      {
        stepId: 'write_tests',
        role: 'builder',
        model: loaded.model,
        prompt: testsPrompt({ planPath: loaded.planPath, packPath: loaded.packPath, tests }),
        readOnly: false,
      },
    ],
  });
  if (outcome.status !== 'building') {
    throw new FactoryError({
      code: outcome.status === 'breach' ? 'tests_breach' : 'tests_stopped',
      message: `The write_tests step for ${options.ticket} stopped as ${outcome.status}.`,
      where: 'write_tests',
      next: `Check the run with \`factory status ${options.ticket}\`.`,
      nextCommand: `factory status ${options.ticket}`,
      exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }
}

function reviewArgs(options: RunBuildOptions, loaded: LoadedPlan, scope: WriteScopeOptions) {
  const saveDiff = (): void => saveEvidence(options, loaded.worktree, loaded.bindings.writeScope);
  return {
    env: options.env,
    deps: options.deps,
    log: options.log,
    reader: options.reader,
    repo: options.repo,
    ticket: options.ticket,
    runId: options.runId,
    config: options.config,
    checkout: options.checkout,
    codeHost: options.codeHost,
    worktree: loaded.worktree,
    model: loaded.model,
    reviewerModel: plannerModel({ config: options.config, role: 'reviewer' }),
    runtime: loaded.bindings.runtime,
    writeScope: scope,
    cost: loaded.bindings.cost,
    gateRun: options.gateRun,
    allowedPaths: loaded.allowedPaths,
    denyPaths: loaded.denyPaths,
    checks: loaded.checks,
    criteria: loaded.criteria,
    planPath: loaded.planPath,
    saveDiff,
  };
}

function openPr(options: RunBuildOptions, loaded: LoadedPlan): Promise<OpenedPullRequest> {
  return runOpeningPr({
    env: options.env,
    deps: options.deps,
    log: options.log,
    reader: options.reader,
    repo: options.repo,
    ticket: options.ticket,
    runId: options.runId,
    config: options.config,
    checkout: options.checkout,
    worktree: loaded.worktree,
    planPath: loaded.planPath,
    checks: loaded.checks,
    codeHost: options.codeHost,
  });
}

/** Gates, verifiers, review, or the pull request, from the phase the resume enters. */
async function runTail(
  options: RunBuildOptions,
  loaded: LoadedPlan,
  scope: WriteScopeOptions,
  from: 'gating' | 'verifying' | 'reviewing' | 'opening_pr',
): Promise<OpenedPullRequest> {
  if (from === 'opening_pr') return openPr(options, loaded);
  const shared = {
    env: options.env,
    deps: options.deps,
    log: options.log,
    reader: options.reader,
    repo: options.repo,
    ticket: options.ticket,
    runId: options.runId,
    config: options.config,
    worktree: loaded.worktree,
    model: loaded.model,
    runtime: loaded.bindings.runtime,
    writeScope: scope,
    cost: loaded.bindings.cost,
    gateRun: options.gateRun,
  };
  if (from === 'gating') {
    const gated = await runGating(shared);
    if (gated.fixed) saveEvidence(options, loaded.worktree, loaded.bindings.writeScope);
  }
  if (from === 'gating' || from === 'verifying') {
    const verified = await runVerifying({
      ...shared,
      allowedPaths: loaded.allowedPaths,
      denyPaths: loaded.denyPaths,
      checks: loaded.checks,
    });
    if (verified.fixed) saveEvidence(options, loaded.worktree, loaded.bindings.writeScope);
  }
  return runReviewing(reviewArgs(options, loaded, scope));
}

/**
 * One builder step for an approved run in `awaiting_approval`: reads the plan, checks it can start, installs the
 * worktree once, runs the builder under write scope and writes `evidence/diff.patch`. The gates then run after
 * the diff; a failed gate returns to the builder at most twice (a fix that changed the tree writes the diff
 * again), and a third failure stops the run. When the gates pass the verifiers run: they are code, not a model,
 * and a failed verifier returns to the builder at most twice. When they pass the reviewer runs, read-only, in
 * `reviewing`; changes requested return to the builder at most twice, and a consistent approve commits, pushes
 * `factory/<ticket>-<run-id>` (the whole run id) and opens one draft pull request: the run is `passed` and the command exits 0.
 * A plan with a test check runs write_tests first and freezes those files for the build step.
 * A resume that already installed skips that call. The build step resumes the stored CLI session when the runtime can.
 * Every other exit throws. A failed install leaves the run in
 * `awaiting_approval`; `runSteps` is what moves it to `building`. A failure of the diff or of writing
 * `evidence/diff.patch` also stops the run `needs_human`.
 */
export async function runBuild(options: RunBuildOptions): Promise<OpenedPullRequest> {
  const { env, deps, log, reader, repo, ticket, runId } = options;
  const loaded = loadApproved(options);
  const tree = requireWorktree({ env, deps, log, reader, config: options.config }, runId, ticket);
  assertCanStart({ reader, runId, allowedPaths: loaded.allowedPaths });
  if (!alreadyInstalled(reader, runId, loaded.worktree)) {
    await tree.install({ repoPath: options.checkout, run: options.installRun });
  }
  await rerunWriteTests(options, loaded);
  const frozen = await runFrozenTests({
    env,
    deps,
    log,
    reader,
    repo,
    ticket,
    runId,
    cwd: loaded.worktree,
    model: loaded.model,
    planPath: loaded.planPath,
    packPath: loaded.packPath,
    acChecks: loaded.checks,
    runtime: loaded.bindings.runtime,
    writeScope: loaded.bindings.writeScope,
    cost: loaded.bindings.cost,
  });
  const scope = scopeWith(loaded, frozen.paths);
  const session = loaded.bindings.runtime.capabilities().resume ? latestBuilderSession(reader, runId) : undefined;
  const step: StepSpec = {
    stepId: 'build',
    role: 'builder',
    model: loaded.model,
    prompt: builderPrompt({
      planPath: loaded.planPath,
      packPath: loaded.packPath,
      allowedPaths: loaded.allowedPaths,
      denyPaths: loaded.denyPaths,
      frozenTests: frozen.paths,
    }),
    readOnly: false,
  };
  if (session !== undefined) step.resumeSessionId = session;
  const outcome = await runSteps({
    env,
    deps,
    log,
    reader,
    runtime: loaded.bindings.runtime,
    runId,
    phase: 'building',
    cwd: loaded.worktree,
    writeScope: scope,
    cost: loaded.bindings.cost,
    rerun: options.rerun,
    steps: [step],
  });
  if (outcome.status !== 'building') buildStopped(ticket, outcome);
  saveEvidence(options, loaded.worktree, loaded.bindings.writeScope);
  return runTail(options, loaded, scope, 'gating');
}

/**
 * Continues a run that `resumeRun` already put back in the phase it left.
 * `opening_pr` calls `runOpeningPr` on its own: `runReviewing` would move the run back to `reviewing`.
 */
export async function continueRun(options: ContinueRunOptions): Promise<OpenedPullRequest> {
  const { phase } = options;
  if (phase === 'building' || phase === 'awaiting_approval' || EARLY_PHASES.includes(phase)) {
    if (EARLY_PHASES.includes(phase)) advanceTo(options, 'awaiting_approval');
    return runBuild(options);
  }
  const loaded = loadApproved(options);
  const scope = scopeWith(loaded, readFrozenPaths(options.env, options.repo, options.ticket));
  advanceTo(options, phase);
  if (phase === 'gating' || phase === 'verifying' || phase === 'reviewing' || phase === 'opening_pr') {
    return runTail(options, loaded, scope, phase);
  }
  throw new Error(`resume cannot continue from ${phase}.`);
}
