import { existsSync } from 'node:fs';

import { FactoryError } from '../platform/errors.js';
import { openRunFolder } from '../run-folder/folder.js';
import { assertApprovalCurrent } from './approval.js';
import { writeEvidenceDiff } from '../run-folder/evidence.js';
import { writeSecureFile } from '../run-folder/files.js';
import { writeReport } from '../run-folder/report.js';
import { runById } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import { readRun, type RunStateContext, type RunStatus } from './context.js';
import { runSteps, type StepSpec } from './step-runner.js';
import { transition } from './transition.js';

export interface StubPipelineOptions extends RunStateContext {
  runtime: WorkerRuntime;
  runId: string;
  /** The run's worktree under the cache root. */
  worktree: string;
}

const STUB_MODEL = 'stub-model';

const PLAN_STEP: StepSpec = {
  stepId: 'plan',
  role: 'planner',
  model: STUB_MODEL,
  prompt: 'Write a short stub plan as JSON.',
  readOnly: true,
  outputSchema: { type: 'object' },
};

/** The one build step of the stub pipeline. */
const STUB_BUILD_STEP: StepSpec = {
  stepId: 'implement',
  role: 'implementer',
  model: STUB_MODEL,
  prompt: 'Make the stub change.',
};

/** Phases after `building` that this stub has no work for yet; each one is only entered. */
const PHASES_AFTER_BUILD = ['gating', 'verifying', 'reviewing', 'opening_pr'] as const;

/**
 * Preflight, routing and planning with one stub plan step, then `awaiting_approval`. The run must be in
 * `preflight`. Returns the run status: a stop status when the plan step did not finish.
 */
export async function runStubPlan(options: StubPipelineOptions): Promise<RunStatus> {
  const { runId, worktree, runtime, ...context } = options;
  transition(context, runId, 'routing');
  const outcome = await runSteps({ run: runById(context, runId), runtime, phase: 'planning', cwd: worktree, steps: [PLAN_STEP] });
  if (outcome.status !== 'planning') {
    return outcome.status;
  }
  const run = readRun(context, runId);
  writeSecureFile(openRunFolder(context.env, { repo: run.repo, ticket: run.ticket }).plan.path, '# Plan\n\nA stub plan.\n');
  transition(context, runId, 'awaiting_approval');
  return 'awaiting_approval';
}

/**
 * After an approval was injected: one stub build step, the later phases entered without work, the stub
 * evidence and the report, then `passed` when `canPassFromReport` allows it. A build step that does not
 * finish, or required artifacts that are missing, end the run in a stop status. A run is never left in a phase.
 */
export async function runStubBuild(options: StubPipelineOptions): Promise<RunStatus> {
  const { runId, worktree, runtime, ...context } = options;
  const run = readRun(context, runId);
  assertApprovalCurrent({ env: context.env, reader: context.reader, repo: run.repo, ticket: run.ticket, runId });
  const outcome = await runSteps({ run: runById(context, runId), runtime, phase: 'building', cwd: worktree, steps: [STUB_BUILD_STEP] });
  if (outcome.status !== 'building') {
    return outcome.status;
  }
  for (const phase of PHASES_AFTER_BUILD) {
    transition(context, runId, phase);
  }
  return finishStubRun(context, runId, worktree);
}

/**
 * The end of the stub pipeline, for a run that is in its last phase: the stub evidence diff (kept when one is
 * already there), the report, then `passed`, or `needs_human` when the required artifacts are missing.
 */
function finishStubRun(context: RunStateContext, runId: string, worktree: string): RunStatus {
  const run = readRun(context, runId);
  const diffPath = openRunFolder(context.env, { repo: run.repo, ticket: run.ticket }).diff.path;
  if (!existsSync(diffPath)) {
    writeEvidenceDiff({ env: context.env, repo: run.repo, ticket: run.ticket, diff: '# stub diff\n' });
  }
  writeReport({ env: context.env, log: context.reader, runId, worktreePath: worktree });
  // shortcut: stand-in review and draft_pr, the stub never runs those phases; delete them if the stub should stop at needs_human.
  context.log.appendEvent({
    run_id: runId,
    type: 'review',
    status: 'ok',
    payload: { verdict: 'approve', outcome: 'approve', problems: [] },
  });
  context.log.appendEvent({
    run_id: runId,
    type: 'draft_pr',
    payload: { number: 1, url: 'https://example.invalid/pull/1' },
  });
  try {
    transition(context, runId, 'passed');
    return 'passed';
  } catch (error) {
    if (!(error instanceof FactoryError) || error.code !== 'passed_refused') {
      throw error;
    }
    transition(context, runId, 'needs_human');
    return 'needs_human';
  }
}
