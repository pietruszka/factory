import { join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { CheckRowInput } from '../event-log/schema.js';
import type { GateRunner } from '../gates/gate.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, internal } from '../platform/errors.js';
import { isJsonValue, type JsonRecord, type JsonValue } from '../platform/json.js';
import { acCheckText, type AcCheck, type PlanCriterion } from '../plan/contract.js';
import type { CodeHost } from '../ports/code-host.js';
import { checkReview, parseReviewVerdict, type ReviewCheck, type ReviewVerdict } from '../review/verdict.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { writeReport } from '../run-folder/report.js';
import { enterLoop } from '../run-state/loops.js';
import { isStepDone, runSteps, type StepSpec } from '../run-state/step-runner.js';
import { transition } from '../run-state/transition.js';
import type { StepResult, WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';
import { runOpeningPr, type OpenedPullRequest } from './opening-pr.js';
import { recheckAfterFix } from './verifying.js';

interface RunReviewingOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
  config: Config;
  checkout: string;
  codeHost: CodeHost;
  worktree: string;
  model: string;
  reviewerModel: string;
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  cost: CostOptions;
  gateRun: GateRunner;
  allowedPaths: readonly string[];
  denyPaths: readonly string[];
  checks: readonly AcCheck[];
  criteria: readonly PlanCriterion[];
  planPath: string;
  saveDiff: () => void;
}

/** One acceptance criterion as the reviewer is shown it. */
interface ReviewCriterion {
  ac: number;
  text: string;
  check: string;
}

/** A round that sent the work back: what the builder is told, and how a stop names it. */
interface ReviewRound {
  prompt: string;
  detail: string;
  where: string;
}

const FAILED_NEXT = 'The run is needs_human. The draft PR is not built yet.';
const FIX_LINE = 'Fix the review findings. Change only allowed paths. Do not edit a frozen test.';
const REVIEW_STEPS: readonly string[] = ['review-1', 'review-2', 'review-3'];

const REVIEW_OUTPUT_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'criteria', 'findings'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'changes_requested'] },
    criteria: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ac', 'status'],
        properties: {
          ac: { type: 'integer', minimum: 1 },
          status: { type: 'string', enum: ['met', 'unmet'] },
        },
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'text'],
        properties: {
          severity: { type: 'string', enum: ['blocking', 'minor'] },
          file: { type: 'string' },
          line: { type: 'integer', minimum: 1 },
          text: { type: 'string' },
        },
      },
    },
  },
};

function reviewPrompt(planPath: string, diffPath: string, shown: readonly ReviewCriterion[]): string {
  const lines = [
    `Read the approved plan at ${planPath}. It is outside the worktree.`,
    `Read the diff at ${diffPath}. It is outside the worktree.`,
    'Review only. Change no file.',
    'Acceptance criteria:',
  ];
  for (const criterion of shown) lines.push(`ac-${criterion.ac}: ${criterion.text} Check: ${criterion.check}`);
  lines.push(
    'Reply with JSON only:',
    '{"verdict":"approve","criteria":[{"ac":1,"status":"met"}],"findings":[{"severity":"blocking","file":"src/app.ts","line":1,"text":"what is wrong"}]}',
    'Use verdict "approve" or "changes_requested". Use status "met" or "unmet", one entry per criterion above. A finding needs severity "blocking" or "minor", plus file, line and text.',
  );
  return lines.join('\n');
}

function reviewMarkdown(verdict: ReviewVerdict, check: ReviewCheck, shown: readonly ReviewCriterion[]): string {
  const lines = ['# Review', '', `Verdict: ${verdict.verdict}`, `Outcome: ${check.outcome}`, ''];
  if (check.problems.length > 0) {
    lines.push('## Overridden', '');
    for (const problem of check.problems) lines.push(`Overridden: ${problem}`);
    lines.push('');
  }
  lines.push('## Criteria', '');
  for (const criterion of shown) {
    const row = verdict.criteria.find((item) => item.ac === criterion.ac);
    lines.push(`- ac-${criterion.ac}: ${row === undefined ? 'missing' : row.status}`);
  }
  lines.push('', '## Findings', '');
  for (const finding of verdict.findings) {
    const place = finding.file !== undefined && finding.line !== undefined ? `${finding.file}:${finding.line} ` : '';
    lines.push(`- [${finding.severity}] ${place}${finding.text}`);
  }
  lines.push('');
  return lines.join('\n');
}

/** What the builder is told after a review that sent the work back: each finding, then each problem. */
function fixPrompt(verdict: ReviewVerdict, check: ReviewCheck): string {
  const lines = verdict.findings.map((finding) =>
    finding.file !== undefined && finding.line !== undefined
      ? `${finding.file}:${finding.line} [${finding.severity}] ${finding.text}`
      : `[${finding.severity}] ${finding.text}`,
  );
  return [...lines, ...check.problems, FIX_LINE].join('\n');
}

function detailOf(verdict: ReviewVerdict, check: ReviewCheck): string {
  const blocking = verdict.findings.filter((finding) => finding.severity === 'blocking').length;
  if (blocking === 1) return '1 blocking finding';
  if (blocking > 1) return `${blocking} blocking findings`;
  return check.problems[0] ?? 'changes requested';
}

/** The reply as a JSON value: the adapter's parsed value, else the raw text. Undefined when it is not JSON. */
function replyValue(result: StepResult): JsonValue | undefined {
  try {
    const value: unknown = result.parsed === undefined ? JSON.parse(result.rawText) : result.parsed;
    return isJsonValue(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** A finished review step: the same result, or `malformed` when the reply is not a verdict. A verdict is stored. */
function judgeReply(result: StepResult, stored: ReviewVerdict[]): StepResult {
  if (result.exitReason !== 'ok') return result;
  const value = replyValue(result);
  if (value === undefined) {
    const notJson: StepResult = { ...result, exitReason: 'malformed', parseError: 'the review reply was not valid JSON' };
    return notJson;
  }
  const parsed = parseReviewVerdict(value);
  if (!parsed.ok) {
    const notVerdict: StepResult = { ...result, exitReason: 'malformed', parseError: parsed.parseError };
    return notVerdict;
  }
  stored.push(parsed.verdict);
  return result;
}

/** The runtime, except that a reply to `review-1` to `review-3` is read as a verdict before the step runner sees it. */
function readingRuntime(runtime: WorkerRuntime, stored: ReviewVerdict[]): WorkerRuntime {
  return {
    id: runtime.id,
    capabilities: () => runtime.capabilities(),
    detectVersion: () => runtime.detectVersion(),
    start: (request) => {
      const running = runtime.start(request);
      if (!REVIEW_STEPS.includes(request.stepId)) return running;
      return { events: running.events, result: running.result.then((result) => judgeReply(result, stored)), kill: () => running.kill() };
    },
  };
}

/**
 * Runs the reviewer on the diff, read-only, in `reviewing`: `review-1`, then `review-2` and `review-3` after a
 * return to the builder. A verdict that disagrees with itself is treated as changes requested. Changes requested go
 * back to the builder as `review-fix-1`, then `review-fix-2`; the gates and both verifiers run again after each
 * fix, in this phase. The third refusal leaves the run `needs_human` and throws `review_failed`. A consistent
 * approve moves the run to `opening_pr`, commits, pushes `factory/<ticket>-<run-id>` (the whole run id), opens one draft pull request and
 * returns it with the run `passed`.
 */
export async function runReviewing(options: RunReviewingOptions): Promise<OpenedPullRequest> {
  const { env, deps, log, reader, repo, ticket, runId, worktree, writeScope, cost } = options;
  const context = { env, deps, log, reader };
  const opened = openRunFolder(env, { repo, ticket });
  opened.require();
  const diffPath = opened.diff.path;
  const shown: ReviewCriterion[] = options.checks.map((check) => ({
    ac: check.ac,
    text: options.criteria.find((criterion) => criterion.ac === check.ac)?.text ?? '',
    check: acCheckText(check),
  }));
  const next = `Check the run with \`factory status ${ticket}\`.`;

  function stopped(code: string, message: string, where: string, breach: boolean): never {
    throw new FactoryError({
      code,
      message,
      where,
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: breach ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }

  function stopApproved(): Promise<OpenedPullRequest> {
    transition(context, runId, 'opening_pr');
    return runOpeningPr({
      env,
      deps,
      log,
      reader,
      repo,
      ticket,
      runId,
      config: options.config,
      checkout: options.checkout,
      worktree,
      planPath: options.planPath,
      checks: options.checks,
      codeHost: options.codeHost,
    });
  }

  function stopFailed(round: ReviewRound): never {
    log.appendEvent({ run_id: runId, type: 'run_stop', status: 'needs_human', payload: { next: FAILED_NEXT } });
    writeReport({ env, log: reader, runId, worktreePath: worktree });
    throw new FactoryError({
      code: 'review_failed',
      message: `Review of ${ticket} needs a human: ${round.detail}.`,
      where: round.where,
      next: FAILED_NEXT,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  /** The verdict is stored as an event, a row per plan criterion, and `review.md`. */
  function record(verdict: ReviewVerdict, check: ReviewCheck): void {
    const { id } = log.appendEvent({
      run_id: runId,
      type: 'review',
      status: check.outcome === 'approve' ? 'ok' : 'failed',
      payload: { verdict: verdict.verdict, outcome: check.outcome, problems: [...check.problems] },
    });
    if (options.checks.length > 0) {
      log.appendCheckRows(
        id,
        options.checks.map((criterion) => {
          const row = verdict.criteria.find((item) => item.ac === criterion.ac);
          const stored: CheckRowInput = { gate: 'review', item: `ac-${criterion.ac}`, ok: row !== undefined && row.status === 'met' };
          if (row === undefined) stored.note = 'missing';
          else if (row.status === 'unmet') stored.note = 'unmet';
          return stored;
        }),
      );
    }
    writeSecureFile(join(opened.path, 'review.md'), reviewMarkdown(verdict, check, shown));
  }

  /** Done `review-1` .. `stepId` attempts. A later review step is not counted. */
  function doneReviews(stepId: string): number {
    let count = 0;
    for (const id of REVIEW_STEPS) {
      if (isStepDone(context, runId, id)) count += 1;
      if (id === stepId) break;
    }
    return count;
  }

  /** One review step. Undefined for a consistent approve; otherwise the round that sends the work back. */
  async function oneReview(round: number): Promise<ReviewRound | undefined> {
    const stepId = `review-${round}`;
    const stored: ReviewVerdict[] = [];
    const step: StepSpec = {
      stepId,
      role: 'reviewer',
      model: options.reviewerModel,
      prompt: reviewPrompt(options.planPath, diffPath, shown),
      readOnly: true,
      outputSchema: REVIEW_OUTPUT_SCHEMA,
    };
    const reviewEvents = reader.query("SELECT id FROM events WHERE run_id = ? AND type = 'review'", runId).length;
    // A done attempt is not a verdict until record() writes the review event. The cap can stop the run between the two.
    const rerun = isStepDone(context, runId, stepId) && reviewEvents < doneReviews(stepId) ? [stepId] : undefined;
    const outcome = await runSteps({
      ...context,
      runtime: readingRuntime(options.runtime, stored),
      runId,
      phase: 'reviewing',
      cwd: worktree,
      writeScope,
      cost,
      steps: [step],
      rerun,
    });
    if (outcome.status !== 'reviewing') {
      const breach = outcome.status === 'breach';
      stopped(breach ? 'review_breach' : 'review_stopped', `The review step for ${ticket} stopped as ${outcome.status}.`, stepId, breach);
    }
    const verdict = stored[0];
    if (verdict === undefined) {
      throw internal({
        code: 'internal_error',
        message: `The review step ${stepId} for ${ticket} finished without a verdict.`,
        where: stepId,
        next,
      });
    }
    const check = checkReview(verdict, options.checks);
    record(verdict, check);
    if (check.outcome === 'approve') return undefined;
    return { prompt: fixPrompt(verdict, check), detail: detailOf(verdict, check), where: stepId };
  }

  async function oneFix(round: ReviewRound): Promise<void> {
    const decision = enterLoop(context, runId, 'review');
    if (!decision.allowed) stopFailed(round);
    const step: StepSpec = {
      stepId: `review-fix-${decision.count}`,
      role: 'builder',
      model: options.model,
      prompt: round.prompt,
      readOnly: false,
    };
    const session = latestBuilderSession(reader, runId);
    if (session !== undefined) step.resumeSessionId = session;
    const outcome = await runSteps({
      ...context,
      runtime: options.runtime,
      runId,
      phase: 'reviewing',
      cwd: worktree,
      writeScope,
      cost,
      steps: [step],
    });
    if (outcome.status !== 'reviewing') {
      const breach = outcome.status === 'breach';
      stopped(
        breach ? 'review_fix_breach' : 'review_fix_stopped',
        `The review fix step for ${ticket} stopped as ${outcome.status}.`,
        step.stepId,
        breach,
      );
    }
    options.saveDiff();
  }

  /** The gates and both verifiers again. A failure is the next round, and names the check that failed. */
  async function recheck(round: number): Promise<ReviewRound | undefined> {
    const failure = await recheckAfterFix({
      env,
      deps,
      log,
      reader,
      repo,
      ticket,
      runId,
      config: options.config,
      worktree,
      writeScope,
      cost,
      gateRun: options.gateRun,
      allowedPaths: options.allowedPaths,
      denyPaths: options.denyPaths,
      checks: options.checks,
      round,
    });
    if (failure === undefined) return undefined;
    return { prompt: failure.prompt, detail: `${failure.name}: ${failure.reason}`, where: failure.name };
  }

  const first = await oneReview(1);
  if (first === undefined) return stopApproved();
  await oneFix(first);
  const afterFirst = await recheck(1);
  const second = afterFirst ?? (await oneReview(2));
  if (second === undefined) return stopApproved();
  await oneFix(second);
  const afterSecond = await recheck(2);
  const third = afterSecond ?? (await oneReview(3));
  if (third === undefined) return stopApproved();
  await oneFix(third);
  throw internal({
    code: 'internal_error',
    message: `Review for ${ticket} ran past the third failure.`,
    where: 'reviewing',
    next,
  });
}
