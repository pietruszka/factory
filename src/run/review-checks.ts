import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import { openBudget } from '../cost/budget.js';
import type { CostOptions } from '../cost/types.js';
import type { GateRunner } from '../gates/gate.js';
import { openGateSuite } from '../gates/suite.js';
import type { PlanCriterion } from '../plan/contract.js';
import { FactoryError, internal, refused } from '../platform/errors.js';
import { checkReview, type ReviewCheck, type ReviewVerdict } from '../review/verdict.js';
import type { RunScopedFolder } from '../run-folder/folder.js';
import { refusalSuffix, runSteps } from '../run-state/step-runner.js';
import type { Run } from '../session/run.js';
import { runGit } from '../worktree/git.js';
import { readingRuntime, REVIEW_OUTPUT_SCHEMA, storeReview } from './reviewing.js';

interface ReviewDiffInput {
  env: NodeJS.ProcessEnv;
  checkout: string;
  worktree: string;
  baseRef: string;
  headSha: string;
  diff: RunScopedFolder['diff'];
}

const DIFF_MAX_BUFFER = 256 * 1024 * 1024;

/** `git diff <base>...<head>` written to `evidence/diff.patch`. The base fetch adds objects and moves no ref. */
export function writeReviewDiff({ env, checkout, worktree, baseRef, headSha, diff }: ReviewDiffInput): string {
  const failed = (stderr: string) =>
    refused({
      code: 'pull_request_diff_failed',
      message: `git could not diff the pull request against ${baseRef}: ${stderr}`,
      where: checkout,
      next: 'Check that git can fetch the base branch from origin, then run factory review again.',
    });
  // --refmap= keeps git from updating origin/<base> in the owner's checkout.
  const fetched = runGit(env, checkout, ['fetch', '--quiet', '--no-tags', '--refmap=', 'origin', `refs/heads/${baseRef}`], {
    profile: 'user',
  });
  if (!fetched.ok) throw failed(fetched.stderr);
  const base = runGit(env, checkout, ['rev-parse', 'FETCH_HEAD'], { profile: 'isolated' });
  if (!base.ok) throw failed(base.stderr);
  const patch = runGit(env, worktree, ['diff', '--no-ext-diff', '--no-textconv', `${base.stdout}...${headSha}`], {
    profile: 'isolated',
    maxBuffer: DIFF_MAX_BUFFER,
  });
  if (!patch.ok) throw failed(patch.stderr);
  return diff.write(patch.stdout === '' ? '' : `${patch.stdout}\n`);
}

interface ReviewChecksInput {
  config: Config;
  url: string;
  ticket: string;
  criteria: readonly PlanCriterion[];
  worktree: string;
  diffPath: string;
  gateRun: GateRunner;
  runtime: PlanCommandOptions['runtime'];
  cost: CostOptions | undefined;
}

interface ReviewedGate {
  gate: string;
  ok: boolean;
  note: string;
}

export interface ReviewChecks {
  outcome: ReviewCheck['outcome'];
  gates: ReviewedGate[];
}

function reviewPrompt(input: ReviewChecksInput, gates: readonly ReviewedGate[]): string {
  return [
    `Review the pull request ${input.url} for ticket ${input.ticket}. The worktree is at the pull request head.`,
    `Read the diff at ${input.diffPath}. It is outside the worktree.`,
    'Review only. Change no file.',
    'Gate results:',
    ...gates.map((gate) => `gates.${gate.gate}: ${gate.ok ? 'ok' : 'failed'} (${gate.note})`),
    'Acceptance criteria:',
    ...input.criteria.map((criterion) => `ac-${criterion.ac}: ${criterion.text}`),
    'Reply with JSON only:',
    '{"verdict":"approve","criteria":[{"ac":1,"status":"met"}],"findings":[{"severity":"blocking","file":"src/app.ts","line":1,"text":"what is wrong"}]}',
    'Use verdict "approve" or "changes_requested". Use status "met" or "unmet", one entry per criterion above. A finding needs severity "blocking" or "minor", plus file, line and text.',
  ].join('\n');
}

/**
 * Flow F after intake: every configured gate in `gating` (a red gate does not stop the review), then one
 * read-only `review-1` step in `reviewing`. No fix or revision loop: the verdict is stored and the run stays
 * in `reviewing`.
 */
export async function runReviewChecks(run: Run, input: ReviewChecksInput): Promise<ReviewChecks> {
  const { config, worktree } = input;
  const { env, deps, log, reader } = run.context;
  const model = plannerModel({ config, role: 'reviewer' });
  const bindings = plannerBindings({ env, deps, config, flow: run.flow, log, runtime: input.runtime, cost: input.cost });
  const budget = openBudget(run, bindings.cost);

  const suite = openGateSuite(run, { config, worktree, budget, gateRun: input.gateRun });
  run.transition('gating');
  const gates = (await suite.runEvery()).map(({ gate, ok, note }) => ({ gate, ok, note }));

  const stored: ReviewVerdict[] = [];
  const outcome = await runSteps({
    run,
    runtime: readingRuntime(bindings.runtime, stored),
    phase: 'reviewing',
    cwd: worktree,
    // No role_write_globs: a flow F step writes nothing, whatever the config allows the role elsewhere.
    writeScope: { ...bindings.writeScope, config: { ...bindings.writeScope.config, role_write_globs: {} } },
    budget,
    steps: [{ stepId: 'review-1', role: 'reviewer', model, prompt: reviewPrompt(input, gates), readOnly: true, outputSchema: REVIEW_OUTPUT_SCHEMA }],
  });
  if (outcome.status !== 'reviewing') {
    const breach = outcome.status === 'breach';
    throw new FactoryError({
      code: breach ? 'review_breach' : 'review_stopped',
      message: `The review step for ${input.url} stopped as ${outcome.status}.${refusalSuffix(reader, run.runId)}`,
      where: 'review-1',
      next: `Run factory review ${input.url} again.`,
      exitCode: breach ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }
  const verdict = stored[0];
  if (verdict === undefined) {
    throw internal({
      code: 'internal_error',
      message: `The review step for ${input.url} finished without a verdict.`,
      where: 'review-1',
      next: `Run factory review ${input.url} again.`,
    });
  }
  const check = checkReview(verdict, input.criteria);
  storeReview(run, 'review-1', verdict, check, input.criteria);
  return { outcome: check.outcome, gates };
}
