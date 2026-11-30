import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import type { CostOptions } from '../cost/types.js';
import { plannerPrompt, plannerRetryPrompt, validatePlan, type PlanCriterion } from '../plan/contract.js';
import { runFolderPath } from '../run-folder/path.js';
import { writeSecureFile } from '../run-folder/files.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { readRun, type RunStateContext, type RunStatus } from './context.js';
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
  cost: CostOptions;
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
 * folder and removed from the worktree, and the run stops at `awaiting_approval`. A second invalid plan, or a
 * missing `plan.md`, ends the run as `needs_human`; any earlier stop (including `breach`) copies nothing.
 */
export async function runPlan(options: PlanOptions): Promise<PlanResult> {
  const { runId, worktree, runtime, model, writeScope, packPath, criteria, protectedGlobs, ...context } = options;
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
  let outcome = await attempt(plannerPrompt(packPath));
  let verdict: ReturnType<typeof validatePlan>;
  for (let retried = false; ; retried = true) {
    if (outcome.status !== phase) {
      return { status: outcome.status };
    }
    if (!existsSync(scratch)) {
      transition(context, runId, 'needs_human');
      return { status: 'needs_human' };
    }
    verdict = validatePlan({ markdown: readFileSync(scratch, 'utf8'), criteria, protectedGlobs });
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
  writeSecureFile(join(runFolderPath(context.env, run.repo, run.ticket), output), readFileSync(scratch, 'utf8'));
  unlinkSync(scratch);
  transition(context, runId, stopAt);
  if (!verdict.approvable) {
    context.log.appendEvent({ run_id: runId, type: 'run_stop', status: stopAt, payload: { next: BLOCKING_NEXT } });
    return { status: stopAt, next: BLOCKING_NEXT, questions: verdict.questions };
  }
  return {
    status: stopAt,
    next: `Approve the plan with factory approve ${run.ticket}.`,
    nextCommand: `factory approve ${run.ticket}`,
  };
}
