import { z } from 'zod';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import type { CheckRowInput } from '../event-log/schema.js';
import type { GateRunner } from '../gates/gate.js';
import { FactoryError, internal } from '../platform/errors.js';
import { isJsonRecord, isJsonValue, type JsonRecord, type JsonValue } from '../platform/json.js';
import { acCheckText, type AcCheck, type PlanCriterion } from '../plan/contract.js';
import type { CodeHost } from '../ports/code-host.js';
import { checkReview, parseReviewVerdict, type ReviewCheck, type ReviewVerdict } from '../review/verdict.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import type { UiPorts } from '../ports/ui-browser.js';
import { isStepDone, refusalSuffix, runSteps, type StepSpec } from '../run-state/step-runner.js';
import { stop, type Run } from '../session/run.js';
import type { StepResult, WorkerRuntime } from '../worker-runtime/types.js';
import { requireWorktree } from '../worktree/handle.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';
import { saveEvidence } from './evidence.js';
import { runOpeningPr, type OpenedPullRequest } from './opening-pr.js';
import { recheckAfterFix } from './verifying.js';

interface RunReviewingInput {
  config: Config;
  checkout: string;
  codeHost: CodeHost;
  model: string;
  reviewerModel: string;
  runtime: WorkerRuntime;
  gateRun: GateRunner;
  ui: UiPorts;
  plan: { path: string; allowedPaths: readonly string[]; denyPaths: readonly string[]; checks: readonly AcCheck[]; repro?: string | undefined };
  criteria: readonly PlanCriterion[];
  /** WriteScopeOptions until a later ticket can pass the FAC-171 handle. runSteps still opens it. */
  writeScope: WriteScopeOptions;
  budget: Budget;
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

const reviewSchema = (evidence: JsonRecord): JsonRecord => ({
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
          ...evidence,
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
});
const REVIEW_OUTPUT_SCHEMA = reviewSchema({});
/** Flow F: each criterion may name the file and line that show it. */
export const EVIDENCE_REVIEW_OUTPUT_SCHEMA = reviewSchema({ file: { type: 'string' }, line: { type: 'integer', minimum: 1 } });

function reviewPrompt(planPath: string, diffPath: string, shown: readonly ReviewCriterion[], repro: string | undefined): string {
  const lines = [
    `Read the approved plan at ${planPath}. It is outside the worktree.`,
    `Read the diff at ${diffPath}. It is outside the worktree.`,
    'Review only. Change no file.',
    ...(repro === undefined ? [] : [`This is a bug fix. The reproduction test ${repro} failed before the change and passes now. Check that the change fixes the cause.`]),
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

function parseJson(text: string): JsonValue | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isJsonValue(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The object that ends at the last `}`. The first `{` whose slice parses wins, so nested criteria stay inside it. */
function widestObject(text: string): JsonValue | undefined {
  // shortcut: the verdict is the object that ends at the last `}` in rawText, not the last assistant event. Upgrade when a reply has a `}` after the verdict.
  const end = text.lastIndexOf('}');
  if (end < 0) return undefined;
  for (let start = text.indexOf('{'); start >= 0 && start < end; start = text.indexOf('{', start + 1)) {
    const value = parseJson(text.slice(start, end + 1));
    if (value !== undefined && isJsonRecord(value)) return value;
  }
  return undefined;
}

/** The reply as a JSON value: the adapter's parsed value, else the raw text, including a trailing object. Undefined when it is not JSON. */
export function replyValue(result: StepResult): JsonValue | undefined {
  if (result.parsed !== undefined) return isJsonValue(result.parsed) ? result.parsed : undefined;
  const direct = parseJson(result.rawText.trim());
  if (direct !== undefined) return direct;
  return widestObject(result.rawText);
}

interface ReviewDecision {
  result: StepResult;
  verdict?: ReviewVerdict;
}

/** One parse of a finished review reply. `verdict` is set only when the result stays `ok`. */
function reviewDecision(result: StepResult): ReviewDecision {
  if (result.exitReason !== 'ok') return { result };
  const value = replyValue(result);
  if (value === undefined) {
    return { result: { ...result, exitReason: 'malformed', parseError: 'the review reply was not valid JSON' } };
  }
  const parsed = parseReviewVerdict(value);
  if (!parsed.ok) {
    return { result: { ...result, exitReason: 'malformed', parseError: parsed.parseError } };
  }
  return { result, verdict: parsed.verdict };
}

/** The result `judgeReply` would store, without pushing the verdict. */
export function judgeReviewReply(result: StepResult): StepResult {
  return reviewDecision(result).result;
}

/** A finished review step: the same result, or `malformed` when the reply is not a verdict. A verdict is stored. */
function judgeReply(result: StepResult, stored: ReviewVerdict[]): StepResult {
  const judged = reviewDecision(result);
  if (judged.verdict !== undefined) stored.push(judged.verdict);
  return judged.result;
}

/** The runtime, except that a reply to `review-1` to `review-3` is read as a verdict before the step runner sees it. */
export function readingRuntime(runtime: WorkerRuntime, stored: ReviewVerdict[]): WorkerRuntime {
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

function attemptOf(run: Run, stepId: string): number {
  const raw = run.context.reader.query('SELECT MAX(attempt) AS n FROM steps WHERE run_id = ? AND step = ?', run.runId, stepId)[0]?.n;
  const asNumber = z.number().safeParse(raw);
  const asBig = z.bigint().safeParse(raw);
  const n = asNumber.success ? asNumber.data : asBig.success ? Number(asBig.data) : Number.NaN;
  if (!Number.isInteger(n) || n < 1) {
    throw internal({
      code: 'internal_error',
      message: `The review step ${stepId} for ${run.ticket} has no attempt.`,
      where: stepId,
      next: `Check the run with \`factory status ${run.ticket}\`.`,
    });
  }
  return n;
}

/** The verdict as a `review` event, with a check row per criterion. */
export function storeReview(
  run: Run,
  stepId: string,
  verdict: ReviewVerdict,
  check: ReviewCheck,
  criteria: readonly { ac: number }[],
): void {
  const { id } = run.context.log.appendEvent({
    run_id: run.runId,
    type: 'review',
    step: stepId,
    attempt: attemptOf(run, stepId),
    status: check.outcome === 'approve' ? 'ok' : 'failed',
    payload: {
      verdict: verdict.verdict,
      outcome: check.outcome,
      problems: [...check.problems],
      findings: verdict.findings.map((finding) => {
        if (finding.file !== undefined && finding.line !== undefined) {
          return { severity: finding.severity, file: finding.file, line: finding.line, text: finding.text };
        }
        if (finding.file !== undefined) return { severity: finding.severity, file: finding.file, text: finding.text };
        if (finding.line !== undefined) return { severity: finding.severity, line: finding.line, text: finding.text };
        return { severity: finding.severity, text: finding.text };
      }),
    },
  });
  if (criteria.length === 0) return;
  run.context.log.appendCheckRows(
    id,
    criteria.map((criterion) => {
      const row = verdict.criteria.find((item) => item.ac === criterion.ac);
      const stored: CheckRowInput = { gate: 'review', item: `ac-${criterion.ac}`, ok: row !== undefined && row.status === 'met' };
      if (row === undefined) stored.note = 'missing';
      else if (row.status === 'unmet') stored.note = 'unmet';
      return stored;
    }),
  );
}

/**
 * Runs the reviewer on the diff, read-only, in `reviewing`: `review-1`, then `review-2` and `review-3` after a
 * return to the builder. A verdict that disagrees with itself is treated as changes requested. Changes requested go
 * back to the builder as `review-fix-1`, then `review-fix-2`; the gates and both verifiers run again after each
 * fix, in this phase. The third refusal leaves the run `needs_human` and throws `review_failed`. A consistent
 * approve moves the run to `opening_pr`, commits, pushes `factory/<ticket>-<run-id>` (the whole run id), opens one draft pull request and
 * returns it with the run `passed`.
 */
export async function runReviewing(run: Run, input: RunReviewingInput): Promise<OpenedPullRequest> {
  const { writeScope, budget } = input;
  const folder = openRunFolder(run.context.env, { repo: run.repo, ticket: run.ticket }).run(run.runId);
  folder.require();
  const diffPath = folder.diff.path;
  const tree = requireWorktree(run.context, run.runId, run.ticket);
  const shown: ReviewCriterion[] = input.plan.checks.map((check) => ({
    ac: check.ac,
    text: input.criteria.find((criterion) => criterion.ac === check.ac)?.text ?? '',
    check: acCheckText(check),
  }));
  const next = `Check the run with \`factory status ${run.ticket}\`.`;

  function stopped(code: string, message: string, where: string, breach: boolean): never {
    throw new FactoryError({
      code,
      message,
      where,
      next,
      nextCommand: `factory status ${run.ticket}`,
      exitCode: breach ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }

  function stopApproved(): Promise<OpenedPullRequest> {
    run.transition('opening_pr');
    return runOpeningPr(run, {
      config: input.config,
      checkout: input.checkout,
      codeHost: input.codeHost,
      checks: input.plan.checks,
    });
  }

  function stopFailed(round: ReviewRound): never {
    stop(run, 'needs_human', { next: FAILED_NEXT, worktreePath: tree.path });
    throw new FactoryError({
      code: 'review_failed',
      message: `Review of ${run.ticket} needs a human: ${round.detail}.`,
      where: round.where,
      next: FAILED_NEXT,
      nextCommand: `factory status ${run.ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  /** The verdict is stored as an event, a row per plan criterion, and `review.md`. */
  function record(stepId: string, verdict: ReviewVerdict, check: ReviewCheck): void {
    storeReview(run, stepId, verdict, check, input.plan.checks);
    writeSecureFile(folder.review.path, reviewMarkdown(verdict, check, shown));
  }

  /** Done `review-1` .. `stepId` attempts. A later review step is not counted. */
  function doneReviews(stepId: string): number {
    let count = 0;
    for (const id of REVIEW_STEPS) {
      if (isStepDone(run.context, run.runId, id)) count += 1;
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
      model: input.reviewerModel,
      prompt: reviewPrompt(input.plan.path, diffPath, shown, input.plan.repro),
      readOnly: true,
      outputSchema: REVIEW_OUTPUT_SCHEMA,
    };
    const reviewEvents = run.context.reader.query("SELECT id FROM events WHERE run_id = ? AND type = 'review'", run.runId).length;
    // A done attempt is not a verdict until record() writes the review event. The cap can stop the run between the two.
    const rerun = isStepDone(run.context, run.runId, stepId) && reviewEvents < doneReviews(stepId) ? [stepId] : undefined;
    const outcome = await runSteps({
      run,
      runtime: readingRuntime(input.runtime, stored),
      phase: 'reviewing',
      cwd: tree.path,
      writeScope,
      budget,
      steps: [step],
      rerun,
    });
    if (outcome.status !== 'reviewing') {
      const breach = outcome.status === 'breach';
      stopped(
        breach ? 'review_breach' : 'review_stopped',
        `The review step for ${run.ticket} stopped as ${outcome.status}.${refusalSuffix(run.context.reader, run.runId)}`,
        stepId,
        breach,
      );
    }
    const verdict = stored[0];
    if (verdict === undefined) {
      throw internal({
        code: 'internal_error',
        message: `The review step ${stepId} for ${run.ticket} finished without a verdict.`,
        where: stepId,
        next,
      });
    }
    const check = checkReview(verdict, input.plan.checks);
    record(stepId, verdict, check);
    if (check.outcome === 'approve') return undefined;
    return { prompt: fixPrompt(verdict, check), detail: detailOf(verdict, check), where: stepId };
  }

  async function oneFix(round: ReviewRound): Promise<void> {
    const decision = run.enterLoop('review');
    if (!decision.allowed) stopFailed(round);
    const step: StepSpec = {
      stepId: `review-fix-${decision.count}`,
      role: 'builder',
      model: input.model,
      prompt: round.prompt,
      readOnly: false,
    };
    const session = latestBuilderSession(run.context.reader, run.runId);
    if (session !== undefined) step.resumeSessionId = session;
    const outcome = await runSteps({
      run,
      runtime: input.runtime,
      phase: 'reviewing',
      cwd: tree.path,
      writeScope,
      budget,
      steps: [step],
    });
    // Before the check: a fix that reached a cap is done, and a resume does not run it again.
    saveEvidence(run, input.writeScope);
    if (outcome.status !== 'reviewing') {
      const breach = outcome.status === 'breach';
      stopped(
        breach ? 'review_fix_breach' : 'review_fix_stopped',
        `The review fix step for ${run.ticket} stopped as ${outcome.status}.${refusalSuffix(run.context.reader, run.runId)}`,
        step.stepId,
        breach,
      );
    }
  }

  /** The gates and both verifiers again. A failure is the next round, and names the check that failed. */
  async function recheck(round: number): Promise<ReviewRound | undefined> {
    const failure = await recheckAfterFix({
      ...run.context,
      repo: run.repo,
      ticket: run.ticket,
      runId: run.runId,
      config: input.config,
      worktree: tree.path,
      writeScope: input.writeScope,
      budget: input.budget,
      gateRun: input.gateRun,
      ui: input.ui,
      allowedPaths: input.plan.allowedPaths,
      denyPaths: input.plan.denyPaths,
      checks: input.plan.checks,
      repro: input.plan.repro,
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
    message: `Review for ${run.ticket} ran past the third failure.`,
    where: 'reviewing',
    next,
  });
}
