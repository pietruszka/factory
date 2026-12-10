import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import type { Config } from '../config/schema.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import type { GateRunner } from '../gates/gate.js';
import { FactoryError, refused } from '../platform/errors.js';
import type { CodeHost } from '../ports/code-host.js';
import { builderPrompt } from '../plan/builder-prompt.js';
import { validatePlan } from '../plan/contract.js';
import { readContextPack } from '../plan/context-pack.js';
import { writeEvidenceDiff } from '../run-folder/evidence.js';
import { runFolderPath } from '../run-folder/path.js';
import { runSteps } from '../run-state/step-runner.js';
import { transition } from '../run-state/transition.js';
import { worktreeDiff } from '../worktree/diff.js';
import { installWorktree, type CommandRunner } from '../worktree/install.js';
import { requireRecordedWorktree } from '../worktree/recorded.js';
import { assertCanStart } from '../worktree/start.js';
import type { WriteScopeConfig, WriteScopeOptions } from '../write-scope/types.js';
import { runFrozenTests } from './frozen-tests.js';
import { runGating } from './gating.js';
import type { OpenedPullRequest } from './opening-pr.js';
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
}

const EVIDENCE_NEXT =
  'The build finished but evidence/diff.patch was not saved. The worktree keeps what the builder changed. Fix the cause, then inspect the worktree; factory resume still runs the stub stages, so it cannot save the real diff.';

/** Writes `evidence/diff.patch` from the worktree. A failure stops the run `needs_human` as `evidence_diff_failed`. */
function saveEvidence(options: RunBuildOptions, worktree: string, tempDir: string): void {
  const { env, deps, log, reader, repo, ticket, runId } = options;
  const baseCommit = String(reader.query('SELECT base_commit FROM runs WHERE run_id = ?', runId)[0]?.base_commit);
  try {
    writeEvidenceDiff({
      env,
      repo,
      ticket,
      diff: worktreeDiff({ env, worktree, baseCommit, indexPath: join(tempDir, 'evidence.index') }),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    transition({ env, deps, log, reader }, runId, 'needs_human');
    log.appendEvent({ run_id: runId, type: 'run_stop', status: 'needs_human', payload: { next: EVIDENCE_NEXT } });
    throw new FactoryError({
      code: 'evidence_diff_failed',
      message: `The build of ${ticket} finished but its diff could not be saved: ${cause}`,
      where: 'evidence/diff.patch',
      next: EVIDENCE_NEXT,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }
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
 * Every other exit throws. A failed install leaves the run in
 * `awaiting_approval`; `runSteps` is what moves it to `building`. A failure of the diff or of writing
 * `evidence/diff.patch` also stops the run `needs_human`.
 */
export async function runBuild(options: RunBuildOptions): Promise<OpenedPullRequest> {
  const { env, deps, log, reader, repo, ticket, runId, flow, checkout, config } = options;
  const context = { env, deps, log, reader };

  const pack = readContextPack({ env, repo, ticket });
  if (pack === undefined) {
    throw refused({
      code: 'pack_missing',
      message: `Run ${runId} has no readable context pack, so the plan cannot be checked.`,
      where: join(runFolderPath(env, repo, ticket), 'context', 'pack.json'),
      next: `Run \`factory plan ${ticket}\` again.`,
      nextCommand: `factory plan ${ticket}`,
    });
  }
  const planPath = join(runFolderPath(env, repo, ticket), 'plan.md');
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
  const { allowed_paths: allowedPaths, deny_paths: denyPaths } = verdict.plan;
  const model = plannerModel({ config, model: options.model, role: 'builder' });
  // Before the install: a successful install is permanent, so a refusal after it could not be retried cleanly.
  assertCanStart({ reader, runId, allowedPaths });

  const worktree = requireRecordedWorktree(reader, runId, ticket);
  await installWorktree({ env, deps, log, reader, runId, repoPath: checkout, path: worktree, run: options.installRun });

  const bindings = plannerBindings({
    env,
    deps,
    config,
    flow,
    log,
    runtime: options.runtime,
    writeScope: options.writeScope,
    cost: options.cost,
  });
  const frozen = await runFrozenTests({
    env,
    deps,
    log,
    reader,
    repo,
    ticket,
    runId,
    cwd: worktree,
    model,
    planPath,
    packPath: pack.path,
    acChecks: verdict.plan.ac_checks,
    runtime: bindings.runtime,
    writeScope: bindings.writeScope,
    cost: bindings.cost,
  });
  const buildConfig: WriteScopeConfig = {
    ...bindings.writeScope.config,
    protected_globs: [...bindings.writeScope.config.protected_globs, ...frozen.paths],
  };
  const outcome = await runSteps({
    ...context,
    runtime: bindings.runtime,
    runId,
    phase: 'building',
    cwd: worktree,
    writeScope: { ...bindings.writeScope, config: buildConfig },
    cost: bindings.cost,
    steps: [
      {
        stepId: 'build',
        role: 'builder',
        model,
        prompt: builderPrompt({
          planPath,
          packPath: pack.path,
          allowedPaths,
          denyPaths,
          frozenTests: frozen.paths,
        }),
        readOnly: false,
      },
    ],
  });
  if (outcome.status !== 'building') {
    throw new FactoryError({
      code: outcome.status === 'breach' ? 'build_breach' : 'build_stopped',
      message: `The build step for ${ticket} stopped as ${outcome.status}.`,
      where: 'build',
      next: `Check the run with \`factory status ${ticket}\`.`,
      nextCommand: `factory status ${ticket}`,
      exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }

  saveEvidence(options, worktree, bindings.writeScope.tempDir);
  const gated = await runGating({
    env,
    deps,
    log,
    reader,
    repo,
    ticket,
    runId,
    config,
    worktree,
    model,
    runtime: bindings.runtime,
    writeScope: { ...bindings.writeScope, config: buildConfig },
    cost: bindings.cost,
    gateRun: options.gateRun,
  });
  if (gated.fixed) saveEvidence(options, worktree, bindings.writeScope.tempDir);
  const verified = await runVerifying({
    env,
    deps,
    log,
    reader,
    repo,
    ticket,
    runId,
    config,
    worktree,
    model,
    runtime: bindings.runtime,
    writeScope: { ...bindings.writeScope, config: buildConfig },
    cost: bindings.cost,
    gateRun: options.gateRun,
    allowedPaths,
    denyPaths,
    checks: verdict.plan.ac_checks,
  });
  if (verified.fixed) saveEvidence(options, worktree, bindings.writeScope.tempDir);
  const reviewerModel = plannerModel({ config, role: 'reviewer' });
  const saveDiff = (): void => saveEvidence(options, worktree, bindings.writeScope.tempDir);
  return runReviewing({
    env,
    deps,
    log,
    reader,
    repo,
    ticket,
    runId,
    config,
    checkout,
    codeHost: options.codeHost,
    worktree,
    model,
    reviewerModel,
    runtime: bindings.runtime,
    writeScope: { ...bindings.writeScope, config: buildConfig },
    cost: bindings.cost,
    gateRun: options.gateRun,
    allowedPaths,
    denyPaths,
    checks: verdict.plan.ac_checks,
    criteria: pack.criteria,
    planPath,
    saveDiff,
  });
}
