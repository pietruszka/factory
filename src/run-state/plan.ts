import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Config } from '../config/schema.js';
import { jsonText } from '../platform/json.js';
import type { Budget } from '../cost/budget.js';
import { MANIFEST_GLOBS, NO_PATH_LINE, plannerPrompt, refinementLines, plannerRetryPrompt, plannerRevisePrompt, validatePlan, type PlanCriterion } from '../plan/contract.js';
import { evaluateShadowVerdict } from '../plan/shadow-verdict.js';
import { openRunFolder } from '../run-folder/folder.js';
import { evidenceOf } from '../run-folder/intake.js';
import { writeSecureFile } from '../run-folder/files.js';
import { approvalHash } from '../run-folder/progress.js';
import { stop, tierOf, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import { textAtCommit } from '../worktree/git.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { type RunStatus } from './context.js';
import { readContextPack } from '../plan/context-pack.js';
import { readPlanFile, restorePlanFile, snapshotPlanFile } from './plan-handoff.js';
import { runSteps, type RunStepsOptions } from './step-runner.js';

interface FlowStep {
  stepId: string;
  role: string;
}

interface PlanningFlowDefinition {
  id: 'A';
  phase: 'planning';
  steps: readonly FlowStep[];
  output: 'plan.md';
  stopAt: 'awaiting_approval';
}

/** Flow A planning only; move the type when a second flow definition is added. */
const FLOW_A_PLANNING: PlanningFlowDefinition = {
  id: 'A',
  phase: 'planning',
  steps: [{ stepId: 'plan', role: 'planner' }],
  output: 'plan.md',
  stopAt: 'awaiting_approval',
};

const BLOCKING_NEXT = 'This plan has blocking questions, so it cannot be approved yet.';
const SYMLINK_ERROR = 'plan.md in the worktree is a symlink.';
const MISSING_PLAN = 'The plan step ended without a plan.md.';

/** One `run_stop` when a plan step left the run in `needs_human` without one (a cap or an earlier stop already stored it). */
function recordPlanFailure(run: Run): void {
  const already = run.context.reader.query(
    "SELECT id FROM events WHERE run_id = ? AND type = 'run_stop' AND status = 'needs_human' LIMIT 1",
    run.runId,
  );
  if (already.length > 0) return;
  const reason = jsonText.safeParse(
    run.context.reader.query(
      "SELECT exit_reason FROM steps WHERE run_id = ? AND step = 'plan' ORDER BY attempt DESC LIMIT 1",
      run.runId,
    )[0]?.exit_reason,
  );
  if (!reason.success || reason.data === '') return;
  stop(run, 'needs_human', { next: `The plan step failed (${reason.data}).` });
}

interface PlanRevise {
  changes: string;
  markdown: string;
}

interface PlanInput {
  runtime: WorkerRuntime;
  /** Worktree path. runSteps takes cwd. Not a Run member. */
  worktree: string;
  model: string;
  /** WriteScopeOptions until a caller can pass the FAC-171 handle. runSteps still opens it. */
  writeScope: WriteScopeOptions;
  /** The context pack the prompt names. */
  packPath: string;
  criteria: readonly PlanCriterion[];
  protectedGlobs: readonly string[];
  /** The config's tier globs, for the shadow verdict. */
  riskTiers: Config['risk_tiers'];
  budget: Budget;
  /** Revise this plan instead of writing a first one. */
  revise?: PlanRevise;
}

export interface PlanResult {
  status: RunStatus;
  next?: string;
  nextCommand?: string;
  /** The validator error of a plan that stayed invalid after the retry. */
  error?: string;
  /** The blocking questions of a valid plan that cannot be approved yet. */
  questions?: readonly string[];
}

/**
 * Runs the Flow A planning step for a run in `routing`, under write scope. A clean step's worktree `plan.md`
 * is checked with `validatePlan`; one invalid plan is sent back once. Only a valid plan is copied into the run
 * folder, from those same bytes, and the run stops at `awaiting_approval`. The worktree path is put back to its
 * pre-step bytes on every exit, or removed when it did not exist. A second invalid plan, a symlink, or a missing
 * `plan.md` ends the run as `needs_human`. A worker that does not finish, and a missing `plan.md`, each write one
 * `run_stop` when that status has none yet. Any earlier stop (including `breach`) copies nothing. With `revise`,
 * the current plan is written after the snapshot, the first prompt is `plannerRevisePrompt`, and the first
 * attempt passes `rerun: ['plan']` because the plan step is already done.
 */
export async function runPlan(run: Run, input: PlanInput): Promise<PlanResult> {
  const { worktree, runtime, model, writeScope, packPath, criteria, riskTiers, revise, budget } = input;
  const context = run.context;
  const runId = run.runId;
  const evidence = evidenceOf({ env: context.env, repo: run.repo, ticket: run.ticket, runId });
  const protectedGlobs = evidence === undefined ? input.protectedGlobs : [...input.protectedGlobs, ...MANIFEST_GLOBS];
  const pack = readContextPack({ env: context.env, repo: run.repo, ticket: run.ticket, runId });
  const extraLines = [
    ...(pack?.refinement === undefined ? [] : refinementLines(pack.refinement)),
    ...(pack?.riskTiers === undefined ? [] : [NO_PATH_LINE]),
  ];
  const { phase, steps, output, stopAt } = FLOW_A_PLANNING;
  const attempt = (prompt: string, rerun?: readonly string[]) => {
    const stepOptions: RunStepsOptions = {
      run,
      runtime,
      phase,
      cwd: worktree,
      writeScope,
      budget,
      // Here, so the first prompt, the retry and a revision all carry it.
      steps: steps.map((step) => ({ ...step, prompt: [prompt, ...extraLines].join('\n'), model, readOnly: false, timeoutMs: budget.remainingMs() })),
    };
    if (rerun !== undefined) stepOptions.rerun = rerun;
    return runSteps(stepOptions);
  };
  const scratch = join(worktree, output);
  const prior = snapshotPlanFile({ path: scratch });
  try {
    if (revise !== undefined) {
      if (prior.kind === 'link') unlinkSync(scratch);
      writeFileSync(scratch, revise.markdown);
    }
    let outcome = await attempt(
      revise === undefined ? plannerPrompt(packPath, run.flow, evidence) : plannerRevisePrompt(packPath, run.flow, revise.changes, evidence),
      revise === undefined ? undefined : ['plan'],
    );
    let verdict: ReturnType<typeof validatePlan>;
    let markdown: string;
    for (let retried = false; ; retried = true) {
      if (outcome.status !== phase) {
        if (outcome.status === 'needs_human') recordPlanFailure(run);
        return { status: outcome.status };
      }
      const taken = readPlanFile({ path: scratch });
      if (taken.kind === 'link') {
        context.log.appendEvent({
          run_id: runId,
          type: 'plan_contract',
          payload: { valid: false, approvable: false, error: SYMLINK_ERROR, questions: [] },
        });
        stop(run, 'needs_human', { next: SYMLINK_ERROR });
        return { status: 'needs_human', error: SYMLINK_ERROR };
      }
      if (taken.kind === 'absent') {
        stop(run, 'needs_human', { next: MISSING_PLAN });
        return { status: 'needs_human' };
      }
      markdown = taken.bytes.toString('utf8');
      verdict = validatePlan({
        markdown,
        criteria,
        protectedGlobs,
        riskTiers: pack?.riskTiers,
        flow: run.flow,
        evidence: evidence?.name,
        baseText: (path) => textAtCommit(context.env, worktree, run.baseCommit(), path),
      });
      type ContractFields = { error: string; repro: NonNullable<Extract<typeof verdict, { ok: true }>['plan']['repro']> };
      const extraFields: Partial<ContractFields> = {};
      if (!verdict.ok) extraFields.error = verdict.error;
      else if (verdict.plan.repro !== undefined) extraFields.repro = verdict.plan.repro;
      context.log.appendEvent({
        run_id: runId,
        type: 'plan_contract',
        payload: {
          valid: verdict.ok,
          approvable: verdict.approvable,
          ...extraFields,
          questions: [...verdict.questions],
        },
      });
      if (verdict.ok || retried) {
        break;
      }
      outcome = await attempt(plannerRetryPrompt(packPath, run.flow, verdict.error, evidence), steps.map((step) => step.stepId));
    }
    if (!verdict.ok) {
      stop(run, 'needs_human', { next: verdict.error });
      return { status: 'needs_human', error: verdict.error };
    }
    writeSecureFile(openRunFolder(context.env, { repo: run.repo, ticket: run.ticket }).run(run.runId).plan.path, markdown);
    run.transition(stopAt);
    // The shadow verdict only records what a person would be told; it never blocks and never approves.
    const shadow = evaluateShadowVerdict({
      valid: true,
      criteriaCovered: true,
      allowedPaths: verdict.plan.allowed_paths,
      blockingQuestions: verdict.questions,
      runTier: tierOf(run),
      riskTiers,
    });
    context.log.appendShadowVerdict({
      run_id: runId,
      plan_hash: approvalHash(markdown),
      would_approve: shadow.wouldApprove,
      rows: shadow.rows,
    });
    if (!verdict.approvable) {
      stop(run, stopAt, { next: BLOCKING_NEXT });
      return { status: stopAt, next: BLOCKING_NEXT, questions: verdict.questions };
    }
    return {
      status: stopAt,
      next: `Approve the plan with factory approve ${run.ticket}.`,
      nextCommand: `factory approve ${run.ticket}`,
    };
  } finally {
    restorePlanFile({ path: scratch, snapshot: prior });
  }
}
