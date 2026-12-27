import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import type { GateRunner } from '../gates/gate.js';
import { openGateSuite, type FailedGate } from '../gates/suite.js';
import { FactoryError, internal } from '../platform/errors.js';
import { refusalSuffix, runSteps, type StepSpec } from '../run-state/step-runner.js';
import { stop, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';
import { saveEvidence } from './evidence.js';

interface RunGatingInput {
  config: Config;
  worktree: string;
  model: string;
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  budget: Budget;
  gateRun: GateRunner;
}

const NO_BUILD_GATE = 'The build gate is not configured (gates.build).';

/** Flow H wants the build to pass, so the report says when there is none. A resume does not say it twice. */
function warnNoBuildGate(run: Run): void {
  const { log, reader } = run.context;
  const said = reader.query("SELECT 1 AS ok FROM events WHERE run_id = ? AND type = 'review_warning' LIMIT 1", run.runId);
  if (said.length === 0) log.appendEvent({ run_id: run.runId, type: 'review_warning', payload: { message: NO_BUILD_GATE } });
}

/**
 * Runs the configured gates in the worktree, lint first. A failed gate goes back to the builder as `fix-1`, then
 * `fix-2`, and every gate runs again from lint. The third failure leaves the run `needs_human` and throws
 * `gates_failed`. Each fix saves the diff again at once, so a stop after it cannot leave the reviewer an old diff.
 */
export async function runGating(run: Run, input: RunGatingInput): Promise<void> {
  const { worktree, budget } = input;
  const suite = openGateSuite(run, { config: input.config, worktree, budget, gateRun: input.gateRun });
  run.transition('gating');
  if (run.flow === 'H' && !suite.gates.some((gate) => gate.name === 'build')) warnNoBuildGate(run);

  function stopFailed(failed: FailedGate): never {
    const next = `Gate gates.${failed.name} failed (${failed.note}). The run is needs_human. Verifiers, review and PR are not built yet.`;
    stop(run, 'needs_human', { next, worktreePath: worktree });
    throw new FactoryError({
      code: 'gates_failed',
      message: `Gates for ${run.ticket} failed on gates.${failed.name}: ${failed.note}.`,
      where: `gates.${failed.name}`,
      next,
      nextCommand: `factory status ${run.ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  async function oneFix(failed: FailedGate): Promise<void> {
    const decision = run.enterLoop('fix');
    if (!decision.allowed) stopFailed(failed);
    const step: StepSpec = {
      stepId: `fix-${decision.count}`,
      role: 'builder',
      model: input.model,
      prompt: suite.fixPrompt(failed),
      readOnly: false,
    };
    const session = latestBuilderSession(run.context.reader, run.runId);
    if (session !== undefined) step.resumeSessionId = session;
    const outcome = await runSteps({
      run,
      runtime: input.runtime,
      phase: 'gating',
      cwd: worktree,
      writeScope: input.writeScope,
      budget,
      steps: [step],
    });
    // Before the check: a fix that reached a cap is done, and a resume does not run it again.
    saveEvidence(run, input.writeScope);
    if (outcome.status !== 'gating') {
      throw new FactoryError({
        code: outcome.status === 'breach' ? 'fix_breach' : 'fix_stopped',
        message: `The fix step for ${run.ticket} stopped as ${outcome.status}.${refusalSuffix(run.context.reader, run.runId)}`,
        where: step.stepId,
        next: `Check the run with \`factory status ${run.ticket}\`.`,
        nextCommand: `factory status ${run.ticket}`,
        exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
      });
    }
  }

  const first = await suite.runAll();
  if (first === undefined) return;
  await oneFix(first);
  const second = await suite.runAll();
  if (second === undefined) return;
  await oneFix(second);
  const third = await suite.runAll();
  if (third === undefined) return;
  await oneFix(third);
  throw internal({
    code: 'internal_error',
    message: `Gates for ${run.ticket} ran past the third failure.`,
    where: 'gating',
    next: `Check the run with \`factory status ${run.ticket}\`.`,
  });
}
