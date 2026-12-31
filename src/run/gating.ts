import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import type { GateRunner } from '../gates/gate.js';
import { openGateSuite, type FailedGate } from '../gates/suite.js';
import { FactoryError } from '../platform/errors.js';
import { stop, workName, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { runFixLoop } from './fix-loop.js';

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
 * Runs the configured gates in the worktree, lint first. A failed gate goes back to the builder as `fix-<n>`
 * (`runFixLoop`), and every gate runs again from lint. A failure past the limit leaves the run `needs_human` and
 * throws `gates_failed`.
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
      message: `Gates for ${workName(run)} failed on gates.${failed.name}: ${failed.note}.`,
      where: `gates.${failed.name}`,
      next,
      nextCommand: `factory status ${run.ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  await runFixLoop(run, {
    ...input,
    phase: 'gating',
    kind: 'fix',
    step: 'fix',
    check: () => suite.runAll(),
    prompt: (failed) => suite.fixPrompt(failed),
    stopFailed,
  });
}
