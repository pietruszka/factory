import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import { fixLoopLimit } from '../cost/caps.js';
import { inPart, stepName, type StepKind } from '../event-log/step-id.js';
import { loopsEntered, type LoopKind } from '../run-state/loops.js';
import { runSteps, type StepSpec } from '../run-state/step-runner.js';
import type { Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';
import { saveEvidence } from './evidence.js';
import { stopStage } from './stage-stop.js';

interface FixLoopInput<Failure> {
  config: Config;
  worktree: string;
  model: string;
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  budget: Budget;
  phase: 'gating' | 'verifying' | 'reviewing';
  kind: Exclude<LoopKind, 'revision'>;
  /** The step id without its number: `verify-fix` gives `verify-fix-1`. */
  step: Extract<StepKind, 'fix' | 'verify-fix' | 'review-fix'>;
  /** One check of the work. Round 1 comes before any fix, round 2 after the first. Undefined when it passes. */
  check: (round: number) => Promise<Failure | undefined>;
  prompt: (failure: Failure) => string;
  /** Ends the stage when the limit is used. The run is already `needs_human`. */
  stopFailed: (failure: Failure) => never;
}

/**
 * Checks the work and sends each failure back to the builder, until the check passes or the run has used
 * `caps.<flow>.fix_loops` fixes of this kind (counted per plan part). Fixes from before a resume count, and so do their
 * rounds: a resume after a fix checks that fix like any other. Each fix saves the diff again at once,
 * so a run that stops after it still shows the current diff.
 */
export async function runFixLoop<Failure>(run: Run, input: FixLoopInput<Failure>): Promise<void> {
  const { worktree, writeScope, phase } = input;
  const part = run.part();
  const limit = fixLoopLimit(input.config.caps, run.flow);
  for (let round = 1 + loopsEntered(run.context, run.runId, input.kind); ; round += 1) {
    const failure = await input.check(round);
    if (failure === undefined) return;
    const decision = run.enterLoop(input.kind, limit);
    if (!decision.allowed) return input.stopFailed(failure);
    const step: StepSpec = {
      stepId: inPart(stepName(input.step, decision.count), part),
      role: 'builder',
      model: input.model,
      prompt: input.prompt(failure),
      readOnly: false,
    };
    const session = latestBuilderSession(run.context.reader, run.runId, part?.part);
    if (session !== undefined) step.resumeSessionId = session;
    const outcome = await runSteps({ run, runtime: input.runtime, phase, cwd: worktree, writeScope, budget: input.budget, steps: [step] });
    // Before the check, so a fix that reached a cap has its diff in the run folder.
    saveEvidence(run, writeScope);
    if (outcome.status !== phase) {
      stopStage(run, outcome.status, { code: input.step.replace('-', '_'), name: input.step.replace('-', ' '), where: step.stepId });
    }
  }
}
