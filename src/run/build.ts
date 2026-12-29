import { existsSync } from 'node:fs';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import type { Config } from '../config/schema.js';
import { openBudget, type Budget } from '../cost/budget.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import type { GateRunner } from '../gates/gate.js';
import { FactoryError } from '../platform/errors.js';
import type { CodeHost } from '../ports/code-host.js';
import { builderPrompt, testsPrompt } from '../plan/builder-prompt.js';
import { chorePaths, MANIFEST_GLOBS, testFile } from '../plan/contract.js';
import { openRunFolder } from '../run-folder/folder.js';
import { openApprovedPlan, requirePack, type ApprovedPlan } from '../run-state/approved-plan.js';
import type { RunStatus } from '../run-state/context.js';
import { runPlan } from '../run-state/plan.js';
import { isStepDone, runSteps, type RunStepsOutcome, type StepSpec } from '../run-state/step-runner.js';
import { advanceRunTo, stop, type Run } from '../session/run.js';
import { requireWorktree } from '../worktree/handle.js';
import { type CommandRunner } from '../worktree/install.js';
import { assertCanStart } from '../worktree/start.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';
import { stopStage } from './stage-stop.js';
import { saveEvidence } from './evidence.js';
import { openFrozenTests } from './frozen-tests-handle.js';
import { runFrozenTests } from './frozen-tests.js';
import { runGating } from './gating.js';
import type { OpenedPullRequest } from './opening-pr.js';
import { runOpeningPr } from './opening-pr.js';
import { failingRepro, runReproducing } from './reproducing.js';
import { runReviewing } from './reviewing.js';
import { BUILD_OUTPUT_SCHEMA, rootCauseRuntime } from './root-cause.js';
import type { UiPorts } from '../ports/ui-browser.js';
import { runVerifying } from './verifying.js';

interface RunBuildInput {
  checkout: string;
  codeHost: CodeHost;
  config: Config;
  /** Injected planner/builder runtime. No runtime handle. */
  runtime?: PlanCommandOptions['runtime'];
  /** Injected model. No model handle. */
  model?: string;
  /** WriteScopeOptions until a caller can pass the FAC-171 handle. runSteps still opens it. */
  writeScope?: WriteScopeOptions;
  /** Injected override plannerBindings already takes; openBudget runs inside loadApproved / planTicket. */
  cost?: CostOptions;
  installRun: CommandRunner;
  gateRun: GateRunner;
  /** The dev server and browser of the mockup verifier. */
  ui: UiPorts;
  /** Step ids to start again even when their latest attempt is done. */
  rerun?: readonly string[];
}

interface ContinueRunInput extends RunBuildInput {
  /** The phase to enter. The caller has already moved the run back to the phase it left. */
  phase: RunStatus;
}

/** A clean resume either opens the draft PR or, after a planning retry, stops at `awaiting_approval`. */
export type ContinueOutcome =
  | OpenedPullRequest
  | {
      message: string;
      data: {
        run_id: string;
        ticket: string;
        repo: string;
        status: 'awaiting_approval';
        run_folder: string;
        approvable: boolean;
        open_questions: readonly string[];
      };
      nextCommand?: string;
    };

interface LoadedPlan {
  plan: ApprovedPlan;
  model: string;
  bindings: ReturnType<typeof plannerBindings>;
  budget: Budget;
  worktree: string;
}

const EARLY_PHASES: readonly RunStatus[] = ['preflight', 'routing', 'planning'];

/** The paths the write scope put back at the latest breach, so the message can name them. */
function breachPaths(run: Run): string {
  const row = run.context.reader.query(
    "SELECT payload_json FROM events WHERE run_id = ? AND type = 'write_scope' AND status = 'breach' ORDER BY id DESC LIMIT 1",
    run.runId,
  )[0];
  return row === undefined ? '' : ` It changed ${readPayload(row, 'write_scope').restored.join(', ')}.`;
}

function buildStopped(run: Run, outcome: RunStepsOutcome, step: 'build' | 'write_repro' = 'build'): never {
  const text =
    outcome.status === 'needs_human' && outcome.stop !== undefined && outcome.stop.rawText !== ''
      ? ` ${outcome.stop.stepId} (${outcome.stop.model}): ${outcome.stop.rawText}`
      : '';
  stopStage(run, outcome.status, {
    code: step === 'build' ? 'build' : 'repro',
    name: step,
    where: step,
    detail: outcome.status === 'breach' ? breachPaths(run) : text,
  });
}

/** The builder gave no valid root cause twice. The next line names the field, so status and the report do too. */
function stopNoRootCause(run: Run, problem: string): never {
  const next = `The builder's reply was refused twice: ${problem}. Run factory resume ${run.ticket} to ask again.`;
  stop(run, 'needs_human', { next });
  throw new FactoryError({
    code: 'root_cause_missing',
    message: `The build step for ${run.ticket} gave no root cause: ${problem}.`,
    where: 'root_cause',
    next,
    nextCommand: `factory status ${run.ticket}`,
    exitCode: EXIT_CODES.needsAttention,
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

function loadApproved(run: Run, input: RunBuildInput): LoadedPlan {
  const { env, deps, log, reader } = run.context;
  const { ticket, runId, flow } = run;
  const { config } = input;
  const plan = openApprovedPlan(run);
  const bindings = plannerBindings({
    env,
    deps,
    config,
    flow,
    log,
    runtime: input.runtime,
    writeScope: input.writeScope,
    cost: input.cost,
  });
  return {
    plan,
    model: plannerModel({ config, model: input.model, role: 'builder' }),
    bindings,
    budget: openBudget(run, bindings.cost),
    worktree: requireWorktree({ env, deps, log, reader, config }, runId, ticket).path,
  };
}

function scopeWith(run: Run, loaded: LoadedPlan, frozenPaths: readonly string[]): WriteScopeOptions {
  const { writeScope } = loaded.bindings;
  const manifests = loaded.plan.evidence === undefined ? [] : MANIFEST_GLOBS;
  return {
    ...writeScope,
    config: {
      ...writeScope.config,
      protected_globs: [...writeScope.config.protected_globs, ...manifests, ...frozenPaths],
      unprotected_paths: chorePaths(run.flow, loaded.plan.allowedPaths),
    },
  };
}

/**
 * A done `write_tests` is skipped by `runFrozenTests`, which also does not take `rerun`.
 * shortcut: an existing frozen-tests.json is reused after this rerun, so its hashes stay as they were; refresh the record when a rerun must refreeze.
 */
async function rerunWriteTests(run: Run, input: RunBuildInput, loaded: LoadedPlan): Promise<void> {
  if (!input.rerun?.includes('write_tests') || !isStepDone(run.context, run.runId, 'write_tests')) return;
  const repro = openFrozenTests(run).reproPath();
  const tests = loaded.plan.checks.flatMap((check) => {
    const path = testFile(check);
    return check.test !== undefined && path !== undefined && path !== repro ? [{ ac: check.ac, ref: check.test, path }] : [];
  });
  if (tests.length === 0) return;
  const paths = [...new Set(tests.map((item) => item.path))];
  const { writeScope } = loaded.bindings;
  const outcome = await runSteps({
    run,
    runtime: loaded.bindings.runtime,
    phase: 'building',
    cwd: loaded.worktree,
    writeScope: {
      ...writeScope,
      config: { ...writeScope.config, role_write_globs: { ...writeScope.config.role_write_globs, builder: paths } },
    },
    budget: loaded.budget,
    rerun: input.rerun,
    steps: [
      {
        stepId: 'write_tests',
        role: 'builder',
        model: loaded.model,
        prompt: testsPrompt({ planPath: loaded.plan.path, packPath: loaded.plan.pack.path, tests }),
        readOnly: false,
      },
    ],
  });
  if (outcome.status !== 'building') {
    stopStage(run, outcome.status, { code: 'tests', name: 'write_tests', where: 'write_tests' });
  }
}

/** Gates, verifiers, review, or the pull request, from the phase the resume enters. */
async function runTail(
  run: Run,
  input: RunBuildInput,
  loaded: LoadedPlan,
  scope: WriteScopeOptions,
  from: 'gating' | 'verifying' | 'reviewing' | 'opening_pr',
): Promise<OpenedPullRequest> {
  if (from === 'opening_pr') {
    return runOpeningPr(run, {
      config: input.config,
      checkout: input.checkout,
      codeHost: input.codeHost,
      checks: loaded.plan.checks,
    });
  }
  const stage = {
    config: input.config,
    worktree: loaded.worktree,
    model: loaded.model,
    runtime: loaded.bindings.runtime,
    writeScope: scope,
    budget: loaded.budget,
    gateRun: input.gateRun,
    ui: input.ui,
  };
  if (from === 'gating') {
    await runGating(run, stage);
  }
  if (from === 'gating' || from === 'verifying') {
    await runVerifying(run, {
      ...stage,
      plan: loaded.plan,
    });
  }
  return runReviewing(run, {
    config: input.config,
    checkout: input.checkout,
    codeHost: input.codeHost,
    model: loaded.model,
    reviewerModel: plannerModel({ config: input.config, role: 'reviewer' }),
    runtime: loaded.bindings.runtime,
    writeScope: scope,
    budget: loaded.budget,
    gateRun: input.gateRun,
    ui: input.ui,
    plan: loaded.plan,
  });
}

/**
 * One builder step for an approved run in `awaiting_approval`: reads the plan, checks it can start, installs the
 * worktree once, runs the builder under write scope and writes `evidence/diff.patch`. The gates then run after
 * the diff; a failed gate returns to the builder up to `caps.<flow>.fix_loops` times (each fix writes the diff
 * again), and the next failure stops the run. When the gates pass the verifiers run: they are code, not a model,
 * and a failed verifier returns to the builder within the same limit, counted on its own. When they pass the reviewer runs, read-only, in
 * `reviewing`; changes requested return to the builder the same way, and a consistent approve commits, pushes
 * `factory/<ticket>-<run-id>` (the whole run id) and opens one draft pull request: the run is `passed` and the command exits 0.
 * A flow E plan first proves the bug in `reproducing` (`runReproducing`).
 * A plan with a test check runs write_tests first and freezes those files for the build step. Flow H skips that.
 * A resume that already installed skips that call. The build step resumes the stored CLI session when the runtime can.
 * Every other exit throws. A failed install leaves the run in
 * `awaiting_approval`; `runSteps` is what moves it to `building`. A failure of the diff or of writing
 * `evidence/diff.patch` also stops the run `needs_human`.
 */
export async function runBuild(run: Run, input: RunBuildInput): Promise<OpenedPullRequest> {
  const { reader } = run.context;
  const loaded = loadApproved(run, input);
  const tree = requireWorktree({ ...run.context, config: input.config }, run.runId, run.ticket);
  assertCanStart({ reader, runId: run.runId, allowedPaths: loaded.plan.allowedPaths });
  if (!alreadyInstalled(reader, run.runId, loaded.worktree)) {
    await tree.install({ repoPath: input.checkout, run: input.installRun });
  }
  if (loaded.plan.repro !== undefined && (run.status() === 'awaiting_approval' || run.status() === 'reproducing')) {
    const stopped = await runReproducing(run, {
      config: input.config,
      worktree: loaded.worktree,
      model: loaded.model,
      planPath: loaded.plan.path,
      packPath: loaded.plan.pack.path,
      repro: loaded.plan.repro,
      evidence: loaded.plan.evidence,
      checks: loaded.plan.checks,
      runtime: loaded.bindings.runtime,
      writeScope: loaded.bindings.writeScope,
      budget: loaded.budget,
      gateRun: input.gateRun,
    });
    if (stopped !== undefined) buildStopped(run, stopped, 'write_repro');
  }
  await rerunWriteTests(run, input, loaded);
  const frozen = await runFrozenTests(run, {
    cwd: loaded.worktree,
    model: loaded.model,
    planPath: loaded.plan.path,
    pack: loaded.plan.pack,
    acChecks: loaded.plan.checks,
    runtime: loaded.bindings.runtime,
    writeScope: loaded.bindings.writeScope,
    budget: loaded.budget,
  });
  const scope = scopeWith(run, loaded, openFrozenTests(run).paths());
  const session = loaded.bindings.runtime.capabilities().resume ? latestBuilderSession(reader, run.runId) : undefined;
  const step: StepSpec = {
    stepId: 'build',
    role: 'builder',
    model: loaded.model,
    prompt: builderPrompt({
      planPath: loaded.plan.path,
      packPath: loaded.plan.pack.path,
      allowedPaths: loaded.plan.allowedPaths,
      denyPaths: loaded.plan.evidence === undefined ? loaded.plan.denyPaths : [...loaded.plan.denyPaths, ...MANIFEST_GLOBS],
      frozenTests: frozen.paths,
      failing: failingRepro(run),
    }),
    readOnly: false,
  };
  if (session !== undefined) step.resumeSessionId = session;
  const reading = loaded.plan.repro === undefined ? undefined : rootCauseRuntime(loaded.bindings.runtime, run.context.log);
  if (reading !== undefined) step.outputSchema = BUILD_OUTPUT_SCHEMA;
  const outcome = await runSteps({
    run,
    runtime: reading?.runtime ?? loaded.bindings.runtime,
    phase: 'building',
    cwd: loaded.worktree,
    writeScope: scope,
    budget: loaded.budget,
    rerun: input.rerun,
    steps: [step],
  });
  const problem = reading?.problem();
  if (outcome.status === 'needs_human' && problem !== undefined) stopNoRootCause(run, problem);
  if (outcome.status !== 'building') buildStopped(run, outcome);
  saveEvidence(run, loaded.bindings.writeScope);
  return runTail(run, input, loaded, scope, 'gating');
}

/** Re-runs the planner when a planning stop left no run-folder `plan.md`. */
async function replan(run: Run, input: ContinueRunInput): Promise<ContinueOutcome> {
  const { env } = run.context;
  const { repo, ticket, runId, flow } = run;
  const folder = openRunFolder(env, { repo, ticket }).run(runId);
  const pack = requirePack(run);
  const bindings = plannerBindings({
    env,
    deps: run.context.deps,
    config: input.config,
    flow,
    log: run.context.log,
    runtime: input.runtime,
    writeScope: input.writeScope,
    cost: input.cost,
  });
  const outcome = await runPlan(run, {
    runtime: bindings.runtime,
    worktree: requireWorktree({ ...run.context, config: input.config }, runId, ticket).path,
    model: plannerModel({ config: input.config, model: input.model }),
    writeScope: bindings.writeScope,
    packPath: pack.path,
    criteria: pack.criteria,
    protectedGlobs: pack.protectedGlobs,
    riskTiers: input.config.risk_tiers,
    budget: openBudget(run, bindings.cost),
  });
  if (outcome.error !== undefined) {
    throw new FactoryError({
      code: 'plan_invalid',
      message: outcome.error,
      where: 'plan.md',
      next: `Read the error, then run \`factory plan ${ticket}\` again.`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }
  if (outcome.status !== 'awaiting_approval') {
    stopStage(run, outcome.status, { code: 'plan', name: 'plan', where: 'plan' });
  }
  const questions = outcome.questions ?? [];
  const result: ContinueOutcome = {
    message: `Planned ${ticket} (run ${runId}); it is awaiting_approval${
      questions.length === 0 ? '.' : ` and not approvable.\n${questions.join('\n')}`
    }`,
    data: {
      run_id: runId,
      ticket,
      repo,
      status: 'awaiting_approval',
      run_folder: folder.path,
      approvable: questions.length === 0,
      open_questions: questions,
    },
  };
  if (outcome.nextCommand !== undefined) return { ...result, nextCommand: outcome.nextCommand };
  return result;
}

/**
 * Continues a run that `resumeRun` already put back in the phase it left.
 * `opening_pr` calls `runOpeningPr` on its own: `runReviewing` would move the run back to `reviewing`.
 * A planning stop with no run-folder `plan.md` re-enters `runPlan` and does not build.
 */
export async function continueRun(run: Run, input: ContinueRunInput): Promise<ContinueOutcome> {
  const { phase } = input;
  if (phase === 'planning' && !existsSync(openRunFolder(run.context.env, { repo: run.repo, ticket: run.ticket }).run(run.runId).plan.path)) {
    return replan(run, input);
  }
  if (phase === 'reproducing') return runBuild(run, input);
  if (phase === 'building' || phase === 'awaiting_approval' || EARLY_PHASES.includes(phase)) {
    if (EARLY_PHASES.includes(phase)) advanceRunTo(run, 'awaiting_approval');
    return runBuild(run, input);
  }
  const loaded = loadApproved(run, input);
  const scope = scopeWith(run, loaded, openFrozenTests(run).paths());
  advanceRunTo(run, phase);
  if (phase === 'gating' || phase === 'verifying' || phase === 'reviewing' || phase === 'opening_pr') {
    return runTail(run, input, loaded, scope, phase);
  }
  throw new Error(`resume cannot continue from ${phase}.`);
}
