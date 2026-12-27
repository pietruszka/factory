import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import { openBudget } from '../cost/budget.js';
import type { CostOptions } from '../cost/types.js';
import type { GateRunner } from '../gates/gate.js';
import { openGateSuite } from '../gates/suite.js';
import type { PlanCriterion } from '../plan/contract.js';
import {
  applyFilter,
  FILTER_OUTPUT_SCHEMA,
  findingsAtHead,
  hasLine,
  parseFilterReply,
  type FilteredFinding,
  type FilterReply,
  type NumberedFinding,
} from '../review/filter.js';
import { FactoryError, internal, refused } from '../platform/errors.js';
import { checkReview, type ReviewCheck, type ReviewVerdict } from '../review/verdict.js';
import type { RunScopedFolder } from '../run-folder/folder.js';
import { writeReport } from '../run-folder/report.js';
import { refusalSuffix, runSteps, type StepSpec } from '../run-state/step-runner.js';
import type { Run } from '../session/run.js';
import type { StepResult, WorkerRuntime } from '../worker-runtime/types.js';
import { runGit } from '../worktree/git.js';
import { readingRuntime, EVIDENCE_REVIEW_OUTPUT_SCHEMA, replyValue, storeReview } from './reviewing.js';

interface ReviewDiffInput {
  env: NodeJS.ProcessEnv;
  checkout: string;
  remote: 'origin' | '.';
  worktree: string;
  baseRef: string;
  headSha: string;
  diff: RunScopedFolder['diff'];
}

const DIFF_MAX_BUFFER = 256 * 1024 * 1024;

/** `git diff <base>...<head>` written to `evidence/diff.patch`. The base fetch adds objects and moves no ref. */
export function writeReviewDiff({ env, checkout, remote, worktree, baseRef, headSha, diff }: ReviewDiffInput): string {
  const failed = (stderr: string) =>
    refused({
      code: 'pull_request_diff_failed',
      message: `git could not diff the pull request against ${baseRef}: ${stderr}`,
      where: checkout,
      next: 'Check that git can fetch the base branch from origin, then run factory review again.',
    });
  // --refmap= keeps git from updating origin/<base> in the owner's checkout.
  const fetched = runGit(env, checkout, ['fetch', '--quiet', '--no-tags', '--refmap=', remote, `refs/heads/${baseRef}`], {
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
  headSha: string;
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

interface ReviewedCriterion {
  ac: number;
  text: string;
  met: boolean;
  /** `file:line` at the head commit, or why there is none. */
  evidence: string;
  /** True when `evidence` is a `file:line` that exists at the head. */
  evidenceFound: boolean;
}

export interface ReviewChecks {
  outcome: ReviewCheck['outcome'];
  /** Why code overrode the reviewer's verdict. */
  problems: readonly string[];
  criteria: ReviewedCriterion[];
  gates: ReviewedGate[];
  /** Every reviewer finding with the filter's decision. */
  findings: FilteredFinding[];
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
    '{"verdict":"approve","criteria":[{"ac":1,"status":"met","file":"src/app.ts","line":1}],"findings":[{"severity":"blocking","file":"src/app.ts","line":1,"text":"what is wrong"}]}',
    'Use verdict "approve" or "changes_requested". Use status "met" or "unmet", one entry per criterion above, with the file and line that show it. A finding needs severity "blocking" or "minor", plus file, line and text.',
  ].join('\n');
}

function filterPrompt(input: ReviewChecksInput, findings: readonly NumberedFinding[]): string {
  return [
    `Another model reviewed the pull request ${input.url}. The worktree is at the pull request head.`,
    `Read the diff at ${input.diffPath}. It is outside the worktree.`,
    'Check each finding against the code. Change no file.',
    'Findings:',
    ...findings.map(({ number, severity, file, line, text }) => `${number}. ${file}:${line} [${severity}] ${text}`),
    'Reply with JSON only:',
    '{"findings":[{"finding":1,"decision":"keep","reason":"one sentence"}]}',
    'One entry per finding above. Use "keep" when the code supports it, "low_confidence" when you cannot tell, "drop" when it is wrong or has no evidence.',
  ].join('\n');
}

/** The runtime, except that a `filter-1` reply is checked before the step runner sees it. */
function filteringRuntime(runtime: WorkerRuntime, asked: readonly NumberedFinding[], stored: FilterReply[]): WorkerRuntime {
  const judge = (result: StepResult): StepResult => {
    if (result.exitReason !== 'ok') return result;
    const value = replyValue(result);
    const parsed = value === undefined ? { ok: false as const, parseError: 'the filter reply was not valid JSON' } : parseFilterReply(value, asked);
    if (!parsed.ok) return { ...result, exitReason: 'malformed', parseError: parsed.parseError };
    stored.push(parsed.reply);
    return result;
  };
  return {
    id: runtime.id,
    capabilities: () => runtime.capabilities(),
    detectVersion: () => runtime.detectVersion(),
    start: (request) => {
      const running = runtime.start(request);
      return { events: running.events, result: running.result.then(judge), kill: () => running.kill() };
    },
  };
}

/**
 * Flow F after intake: every configured gate in `gating` (a red gate does not stop the review), then one
 * read-only `review-1` step in `reviewing`, then `filter-1` on its findings. No fix or revision loop: the
 * verdict and the filtered findings are stored, `report.md` is written and the run stays in `reviewing`.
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

  // No role_write_globs: a flow F step writes nothing, whatever the config allows the role elsewhere.
  const writeScope = { ...bindings.writeScope, config: { ...bindings.writeScope.config, role_write_globs: {} } };

  async function readOnlyStep(runtime: WorkerRuntime, step: StepSpec): Promise<void> {
    const outcome = await runSteps({ run, runtime, phase: 'reviewing', cwd: worktree, writeScope, budget, steps: [step] });
    if (outcome.status === 'reviewing') return;
    const breach = outcome.status === 'breach';
    throw new FactoryError({
      code: breach ? 'review_breach' : 'review_stopped',
      message: `The ${step.stepId} step for ${input.url} stopped as ${outcome.status}.${refusalSuffix(reader, run.runId)}`,
      where: step.stepId,
      next: `Run factory review ${input.url} again.`,
      exitCode: breach ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }

  const stored: ReviewVerdict[] = [];
  await readOnlyStep(readingRuntime(bindings.runtime, stored), {
    stepId: 'review-1',
    role: 'reviewer',
    model,
    prompt: reviewPrompt(input, gates),
    readOnly: true,
    outputSchema: EVIDENCE_REVIEW_OUTPUT_SCHEMA,
  });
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

  const atHead = findingsAtHead(env, worktree, input.headSha, verdict.findings);
  const replies: FilterReply[] = [];
  // Nothing left to judge means no model call.
  if (atHead.length > 0) {
    await readOnlyStep(filteringRuntime(bindings.runtime, atHead, replies), {
      stepId: 'filter-1',
      role: 'filter',
      model: plannerModel({ config, role: 'filter' }),
      prompt: filterPrompt(input, atHead),
      readOnly: true,
      outputSchema: FILTER_OUTPUT_SCHEMA,
    });
  }
  const findings = applyFilter(verdict.findings, atHead, replies[0] ?? []);
  log.appendEvent({ run_id: run.runId, type: 'review_filter', payload: { findings } });
  writeReport({ env, log: reader, runId: run.runId, worktreePath: worktree });
  const criteria = input.criteria.map(({ ac, text }) => {
    const { status, file, line } = verdict.criteria.find((item) => item.ac === ac) ?? {};
    const given = file !== undefined && line !== undefined;
    const evidenceFound = given && hasLine(env, worktree, input.headSha, file, line);
    const evidence = !given ? 'no evidence given' : evidenceFound ? `${file}:${line}` : `${file}:${line}, no such line at the head`;
    return { ac, text, met: status === 'met', evidence, evidenceFound };
  });
  return { outcome: check.outcome, problems: check.problems, criteria, gates, findings };
}
