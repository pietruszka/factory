import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Config } from '../config/schema.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { plannerPrompt, plannerRetryPrompt, plannerRevisePrompt, validatePlan, type PlanCriterion } from '../plan/contract.js';
import { evaluateShadowVerdict } from '../plan/shadow-verdict.js';
import { openRunFolder } from '../run-folder/folder.js';
import { writeSecureFile } from '../run-folder/files.js';
import { approvalHash } from '../run-folder/progress.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { readRun, type RunStateContext, type RunStatus } from './context.js';
import { readPlanFile, restorePlanFile, snapshotPlanFile } from './plan-handoff.js';
import { runSteps, type RunStepsOptions } from './step-runner.js';
import { transition } from './transition.js';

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

interface PlanRevise {
  changes: string;
  markdown: string;
}

export interface PlanOptions extends RunStateContext {
  runtime: WorkerRuntime;
  runId: string;
  /** The run's worktree under the cache root. */
  worktree: string;
  model: string;
  writeScope: WriteScopeOptions;
  /** The context pack the prompt names. */
  packPath: string;
  criteria: readonly PlanCriterion[];
  protectedGlobs: readonly string[];
  /** The config's tier globs, for the shadow verdict. */
  riskTiers: Config['risk_tiers'];
  cost: CostOptions;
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

function readTier(reader: EventLogReadOnly, runId: string): string {
  const tier = reader.query('SELECT tier FROM runs WHERE run_id = ?', runId)[0]?.tier;
  return tier === null || tier === undefined ? '' : String(tier);
}

/**
 * Runs the Flow A planning step for a run in `routing`, under write scope. A clean step's worktree `plan.md`
 * is checked with `validatePlan`; one invalid plan is sent back once. Only a valid plan is copied into the run
 * folder, from those same bytes, and the run stops at `awaiting_approval`. The worktree path is put back to its
 * pre-step bytes on every exit, or removed when it did not exist. A second invalid plan, a symlink, or a missing
 * `plan.md` ends the run as `needs_human`; any earlier stop (including `breach`) copies nothing. With `revise`,
 * the current plan is written after the snapshot, the first prompt is `plannerRevisePrompt`, and the first
 * attempt passes `rerun: ['plan']` because the plan step is already done.
 */
export async function runPlan(options: PlanOptions): Promise<PlanResult> {
  const { runId, worktree, runtime, model, writeScope, packPath, criteria, protectedGlobs, riskTiers, revise, ...context } = options;
  const { phase, steps, output, stopAt } = FLOW_A_PLANNING;
  const attempt = (prompt: string, rerun?: readonly string[]) => {
    const stepOptions: RunStepsOptions = {
      ...context,
      runtime,
      runId,
      phase,
      cwd: worktree,
      writeScope,
      steps: steps.map((step) => ({ ...step, prompt, model, readOnly: false })),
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
      revise === undefined ? plannerPrompt(packPath) : plannerRevisePrompt(packPath, revise.changes),
      revise === undefined ? undefined : ['plan'],
    );
    let verdict: ReturnType<typeof validatePlan>;
    let markdown: string;
    for (let retried = false; ; retried = true) {
      if (outcome.status !== phase) {
        return { status: outcome.status };
      }
      const taken = readPlanFile({ path: scratch });
      if (taken.kind === 'link') {
        context.log.appendEvent({
          run_id: runId,
          type: 'plan_contract',
          payload: { valid: false, approvable: false, error: SYMLINK_ERROR, questions: [] },
        });
        transition(context, runId, 'needs_human');
        context.log.appendEvent({ run_id: runId, type: 'run_stop', status: 'needs_human', payload: { next: SYMLINK_ERROR } });
        return { status: 'needs_human', error: SYMLINK_ERROR };
      }
      if (taken.kind === 'absent') {
        transition(context, runId, 'needs_human');
        return { status: 'needs_human' };
      }
      markdown = taken.bytes.toString('utf8');
      verdict = validatePlan({ markdown, criteria, protectedGlobs });
      type ContractError = { error: string };
      const errorField: Partial<ContractError> = {};
      if (!verdict.ok) errorField.error = verdict.error;
      context.log.appendEvent({
        run_id: runId,
        type: 'plan_contract',
        payload: {
          valid: verdict.ok,
          approvable: verdict.approvable,
          ...errorField,
          questions: [...verdict.questions],
        },
      });
      if (verdict.ok || retried) {
        break;
      }
      outcome = await attempt(plannerRetryPrompt(packPath, verdict.error), steps.map((step) => step.stepId));
    }
    if (!verdict.ok) {
      transition(context, runId, 'needs_human');
      context.log.appendEvent({ run_id: runId, type: 'run_stop', status: 'needs_human', payload: { next: verdict.error } });
      return { status: 'needs_human', error: verdict.error };
    }
    const run = readRun(context, runId);
    writeSecureFile(openRunFolder(context.env, { repo: run.repo, ticket: run.ticket }).plan.path, markdown);
    transition(context, runId, stopAt);
    // The shadow verdict only records what a person would be told; it never blocks and never approves.
    const shadow = evaluateShadowVerdict({
      valid: true,
      criteriaCovered: true,
      allowedPaths: verdict.plan.allowed_paths,
      blockingQuestions: verdict.questions,
      runTier: readTier(context.reader, runId),
      riskTiers,
    });
    context.log.appendShadowVerdict({
      run_id: runId,
      plan_hash: approvalHash(markdown),
      would_approve: shadow.wouldApprove,
      rows: shadow.rows,
    });
    if (!verdict.approvable) {
      context.log.appendEvent({ run_id: runId, type: 'run_stop', status: stopAt, payload: { next: BLOCKING_NEXT } });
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
