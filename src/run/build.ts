import { existsSync } from 'node:fs';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import type { Config } from '../config/schema.js';
import { openBudget, type Budget } from '../cost/budget.js';
import { planScope } from '../cost/caps.js';
import type { CostOptions } from '../cost/types.js';
import { readPayload } from '../event-log/payloads.js';
import { inPart } from '../event-log/step-id.js';
import type { GateRunner } from '../gates/gate.js';
import { FactoryError } from '../platform/errors.js';
import type { CodeHost } from '../ports/code-host.js';
import { builderPrompt } from '../plan/builder-prompt.js';
import { chorePaths, MANIFEST_GLOBS } from '../plan/contract.js';
import { openRunFolder } from '../run-folder/folder.js';
import { openPlanApproval } from '../run-state/approval.js';
import { openApprovedPlan, requirePack, type ApprovedPlan } from '../run-state/approved-plan.js';
import type { RunStatus } from '../run-state/context.js';
import { planOfPart } from '../run-state/parts.js';
import { runPlan } from '../run-state/plan.js';
import { runSteps, type RunStepsOutcome, type StepSpec } from '../run-state/step-runner.js';
import { advanceRunTo, stop, type Run } from '../session/run.js';
import { requireWorktree } from '../worktree/handle.js';
import { alreadyInstalled, type CommandRunner } from '../worktree/install.js';
import { assertCanStart, claimPaths } from '../worktree/start.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';
import { stopStage } from './stage-stop.js';
import { saveEvidence } from './evidence.js';
import { assertNothingUnseen } from './exploring.js';
import { openFrozenTests } from './frozen-tests-handle.js';
import { runFrozenTests } from './frozen-tests.js';
import { runGating } from './gating.js';
import { startFirstPart } from './part-commit.js';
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
  /** `factory resume --skip-explorer`. */
  skipExplorer?: boolean;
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
        parts: number;
        max_cost_usd: number;
        max_minutes: number;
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

/** Gates, verifiers, review, or the pull request, from the phase the resume enters. After the review of a plan part that is not the last one, builds the next. */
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
  const opened = await runReviewing(run, {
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
    rerun: input.rerun,
    skipExplorer: input.skipExplorer,
  });
  return opened ?? buildPart(run, input, loaded);
}

/** The first building phase of an approved run. From here on it holds the files of its plan. */
function leaveApproval(run: Run, plan: ApprovedPlan): void {
  if (run.status() === 'awaiting_approval') claimPaths(run, plan.allowedPaths, run.flow === 'E' ? 'reproducing' : 'building');
  // Also after a crash that came in between.
  startFirstPart(run, plan);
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
 * A plan with several parts goes through all of this once per part, and commits each part before the next (`nextPart`).
 * A plan with a test check runs write_tests first and freezes those files for the build step. Flow H skips that.
 * A resume that already installed skips that call. The build step resumes the stored CLI session when the runtime can.
 * Every other exit throws. A failed install leaves the run in
 * `awaiting_approval`; `leaveApproval` is what moves it on. A failure of the diff or of writing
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
  leaveApproval(run, loaded.plan);
  if (loaded.plan.repro !== undefined && run.status() === 'reproducing') {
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
  return buildPart(run, input, loaded);
}

/** Writes the tests, then the code, of the current plan part, or of the whole plan when it has one part. The gates and what follows come next. */
async function buildPart(run: Run, input: RunBuildInput, loaded: LoadedPlan): Promise<OpenedPullRequest> {
  const { reader } = run.context;
  const part = run.part();
  const plan = planOfPart(loaded.plan, part);
  // A later part has none of these steps yet, so for it this changes nothing.
  const rerun = input.rerun?.map((step) => inPart(step, part));
  const frozen = await runFrozenTests(run, {
    cwd: loaded.worktree,
    model: loaded.model,
    planPath: loaded.plan.path,
    pack: loaded.plan.pack,
    acChecks: plan.checks,
    runtime: loaded.bindings.runtime,
    writeScope: loaded.bindings.writeScope,
    budget: loaded.budget,
    rerun,
  });
  const scope = scopeWith(run, loaded, openFrozenTests(run).paths());
  const session = loaded.bindings.runtime.capabilities().resume ? latestBuilderSession(reader, run.runId, part?.part) : undefined;
  const step: StepSpec = {
    stepId: inPart('build', part),
    role: 'builder',
    model: loaded.model,
    prompt: builderPrompt({
      planPath: loaded.plan.path,
      packPath: loaded.plan.pack.path,
      allowedPaths: plan.allowedPaths,
      denyPaths: loaded.plan.evidence === undefined ? loaded.plan.denyPaths : [...loaded.plan.denyPaths, ...MANIFEST_GLOBS],
      frozenTests: frozen.paths,
      failing: failingRepro(run),
      part: part && { part: part.part, parts: plan.parts, checks: plan.checks },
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
    rerun,
    steps: [step],
  });
  const problem = reading?.problem();
  if (outcome.status === 'needs_human' && problem !== undefined) stopNoRootCause(run, problem);
  if (outcome.status !== 'building') buildStopped(run, outcome);
  saveEvidence(run, loaded.bindings.writeScope);
  return runTail(run, input, loaded, scope, 'gating');
}

/** The result of a resume that ends in `awaiting_approval`. */
function waiting(run: Run, config: Config, message: string, questions: readonly string[], parts: number): Exclude<ContinueOutcome, OpenedPullRequest> {
  const { repo, ticket, runId } = run;
  const scope = planScope(config.caps, run.flow, parts);
  return {
    message: `${message}${scope.line}`,
    data: {
      run_id: runId,
      ticket,
      repo,
      status: 'awaiting_approval',
      run_folder: openRunFolder(run.context.env, { repo, ticket }).run(runId).path,
      approvable: questions.length === 0,
      open_questions: questions,
      ...scope.data,
    },
  };
}

/** Ends a stopped revise: the plan from before it waits for approval again. Starts nothing, and names no command, because the person still wants a change. */
function backToApproval(run: Run, config: Config): ContinueOutcome {
  const { ticket, runId } = run;
  run.transition('awaiting_approval');
  const { questions, parts } = openApprovedPlan(run);
  const go = questions.length > 0
    ? `It is not approvable.\n${questions.join('\n')}`
    : openPlanApproval(run).isCurrent()
      ? `That plan is still approved, so factory run ${ticket} builds it as it is.`
      : `Or approve the plan as it is with factory approve ${ticket}.`;
  return waiting(
    run,
    config,
    `Planning of ${ticket} (run ${runId}) had stopped. The saved plan.md is awaiting_approval again and nothing was built. Run factory revise ${ticket} --changes "..." to change it. ${go}`,
    questions,
    parts.length,
  );
}

/** Re-runs the planner when a planning stop left no run-folder `plan.md`. */
async function replan(run: Run, input: ContinueRunInput): Promise<ContinueOutcome> {
  const { env } = run.context;
  const { ticket, runId, flow } = run;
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
  const result = waiting(
    run,
    input.config,
    `Planned ${ticket} (run ${runId}); it is awaiting_approval${questions.length === 0 ? '.' : ` and not approvable.\n${questions.join('\n')}`}`,
    questions,
    outcome.parts ?? 1,
  );
  if (outcome.nextCommand !== undefined) return { ...result, nextCommand: outcome.nextCommand };
  return result;
}

/**
 * Continues a run that `resumeRun` already put back in the phase it left.
 * `opening_pr` calls `runOpeningPr` on its own: `runReviewing` would move the run back to `reviewing`.
 * A planning stop does not build: with no run-folder `plan.md` it re-enters `runPlan`, else it waits for approval again.
 */
export async function continueRun(run: Run, input: ContinueRunInput): Promise<ContinueOutcome> {
  const { phase } = input;
  if (phase === 'planning') {
    const planned = existsSync(openRunFolder(run.context.env, { repo: run.repo, ticket: run.ticket }).run(run.runId).plan.path);
    return planned ? backToApproval(run, input.config) : replan(run, input);
  }
  if (phase === 'reproducing' || phase === 'building' || phase === 'awaiting_approval') return runBuild(run, input);
  const loaded = loadApproved(run, input);
  const scope = scopeWith(run, loaded, openFrozenTests(run).paths());
  // `--from opening_pr` passes the explorer, which checks this otherwise.
  if (phase === 'opening_pr' && run.status() !== 'opening_pr') assertNothingUnseen(run, scope);
  leaveApproval(run, loaded.plan);
  advanceRunTo(run, phase);
  if (phase === 'gating' || phase === 'verifying' || phase === 'reviewing' || phase === 'opening_pr') {
    return runTail(run, input, loaded, scope, phase);
  }
  throw new Error(`resume cannot continue from ${phase}.`);
}
