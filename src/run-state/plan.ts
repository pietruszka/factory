import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { runFolderPath } from '../run-folder/path.js';
import { writeSecureFile } from '../run-folder/files.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { readRun, type RunStateContext, type RunStatus } from './context.js';
import { runSteps } from './step-runner.js';
import { transition } from './transition.js';

interface FlowStep {
  stepId: string;
  role: string;
  prompt: string;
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
  steps: [{ stepId: 'plan', role: 'planner', prompt: 'Write plan.md in the worktree root. Change no other file.' }],
  output: 'plan.md',
  stopAt: 'awaiting_approval',
};

export interface PlanOptions extends RunStateContext {
  runtime: WorkerRuntime;
  runId: string;
  /** The run's worktree under the cache root. */
  worktree: string;
  model: string;
  writeScope: WriteScopeOptions;
}

export interface PlanResult {
  status: RunStatus;
  next?: string;
  nextCommand?: string;
}

/**
 * Runs the Flow A planning step for a run in `routing`, under write scope. On a clean step the worktree
 * `plan.md` is copied into the run folder and removed, and the run stops at `awaiting_approval`. A missing
 * `plan.md` ends the run as `needs_human`; any earlier stop (including `breach`) copies nothing.
 */
export async function runPlan(options: PlanOptions): Promise<PlanResult> {
  const { runId, worktree, runtime, model, writeScope, ...context } = options;
  const { phase, steps, output, stopAt } = FLOW_A_PLANNING;
  const outcome = await runSteps({
    ...context,
    runtime,
    runId,
    phase,
    cwd: worktree,
    writeScope,
    steps: steps.map((step) => ({ ...step, model, readOnly: false })),
  });
  if (outcome.status !== phase) {
    return { status: outcome.status };
  }
  const scratch = join(worktree, output);
  if (!existsSync(scratch)) {
    transition(context, runId, 'needs_human');
    return { status: 'needs_human' };
  }
  const run = readRun(context, runId);
  writeSecureFile(join(runFolderPath(context.env, run.repo, run.ticket), output), readFileSync(scratch, 'utf8'));
  unlinkSync(scratch);
  transition(context, runId, stopAt);
  return {
    status: stopAt,
    next: `Approve the plan with factory approve ${run.ticket}.`,
    nextCommand: `factory approve ${run.ticket}`,
  };
}
