import { join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import { runGate, type GateName, type GateRunner } from '../gates/gate.js';
import { FactoryError, internal } from '../platform/errors.js';
import { refusalSuffix, runSteps, type StepSpec } from '../run-state/step-runner.js';
import { stop, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';

interface RunGatingInput {
  config: Config;
  worktree: string;
  model: string;
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  budget: Budget;
  gateRun: GateRunner;
}

interface GateSlot {
  name: GateName;
  command: string | null | undefined;
}

interface ConfiguredGate {
  name: GateName;
  command: string;
}

interface FailedGate {
  name: GateName;
  note: string;
  output: string;
}

interface FixPromptInput {
  item: string;
  note: string;
  output: string;
}

/** Ceiling for one gate command, before the run's remaining wall-clock. */
const GATE_TIMEOUT_MS = 600_000;
const FIX_OUTPUT_CAP = 8000;
const CUT_MARKER = '[earlier output cut; last 8000 characters follow]';

function configuredGates(config: Config): ConfiguredGate[] {
  const ordered: readonly GateSlot[] = [
    { name: 'lint', command: config.gates.lint },
    { name: 'typecheck', command: config.gates.typecheck },
    { name: 'test', command: config.gates.test },
    { name: 'build', command: config.gates.build },
    { name: 'e2e', command: config.gates.e2e },
  ];
  const gates: ConfiguredGate[] = [];
  for (const slot of ordered) {
    if (slot.command === undefined || slot.command === null || slot.command === '') continue;
    gates.push({ name: slot.name, command: slot.command });
  }
  return gates;
}

function fixPrompt(input: FixPromptInput): string {
  const output = input.output.length <= FIX_OUTPUT_CAP
    ? input.output
    : `${CUT_MARKER}\n${input.output.slice(input.output.length - FIX_OUTPUT_CAP)}`;
  return [
    `Gate ${input.item} failed.`,
    `Reason: ${input.note}.`,
    'Output:',
    output,
    'Fix the failure. Change only allowed paths. Do not edit a frozen test.',
  ].join('\n');
}

/**
 * Runs the configured gates in the worktree, lint first. A failed gate goes back to the builder as `fix-1`, then
 * `fix-2`, and every gate runs again from lint. The third failure leaves the run `needs_human` and throws
 * `gates_failed`. Returns whether a fix step ran, so the caller can save the diff again.
 */
export async function runGating(run: Run, input: RunGatingInput): Promise<{ fixed: boolean }> {
  const { worktree, budget } = input;
  const gates = configuredGates(input.config);
  const cwd = join(worktree, input.config.gates_cwd);
  run.transition('gating');

  async function oneRound(): Promise<FailedGate | undefined> {
    for (const gate of gates) {
      const result = await runGate({
        ...run.context,
        repo: run.repo,
        ticket: run.ticket,
        runId: run.runId,
        gate: gate.name,
        command: gate.command,
        cwd,
        timeoutMs: Math.min(GATE_TIMEOUT_MS, budget.remainingMs()),
        run: input.gateRun,
        reportPath: gate.name === 'test' ? (input.config.gates.test_report ?? undefined) : undefined,
      });
      if (!result.ok) return { name: gate.name, note: result.note, output: result.output };
    }
    return undefined;
  }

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
      prompt: fixPrompt({ item: `gates.${failed.name}`, note: failed.note, output: failed.output }),
      readOnly: false,
    };
    const session = latestBuilderSession(run.context.reader, run.runId);
    if (session !== undefined) step.resumeSessionId = session;
    const outcome = await runSteps({
      ...run.context,
      runtime: input.runtime,
      runId: run.runId,
      phase: 'gating',
      cwd: worktree,
      writeScope: input.writeScope,
      budget,
      steps: [step],
    });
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

  let fixed = false;
  const first = await oneRound();
  if (first === undefined) return { fixed };
  await oneFix(first);
  fixed = true;
  const second = await oneRound();
  if (second === undefined) return { fixed };
  await oneFix(second);
  const third = await oneRound();
  if (third === undefined) return { fixed };
  await oneFix(third);
  throw internal({
    code: 'internal_error',
    message: `Gates for ${run.ticket} ran past the third failure.`,
    where: 'gating',
    next: `Check the run with \`factory status ${run.ticket}\`.`,
  });
}
