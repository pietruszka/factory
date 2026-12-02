import { join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import { remainingMs } from '../cost/enforce.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import { runGate, type GateName, type GateRunner } from '../gates/gate.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, internal } from '../platform/errors.js';
import { writeReport } from '../run-folder/report.js';
import { enterLoop } from '../run-state/loops.js';
import { runSteps, type StepSpec } from '../run-state/step-runner.js';
import { transition } from '../run-state/transition.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';

interface RunGatingOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
  config: Config;
  worktree: string;
  model: string;
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  cost: CostOptions;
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

function latestSession(reader: EventLogReadOnly, runId: string): string | undefined {
  const rows = reader.query(
    "SELECT step, attempt, cli_session_id FROM steps WHERE run_id = ? AND cli_session_id IS NOT NULL AND step IN ('build', 'fix-1', 'fix-2')",
    runId,
  );
  for (const step of ['fix-2', 'fix-1', 'build']) {
    let best = 0;
    let found: string | undefined;
    for (const row of rows) {
      if (String(row.step) !== step) continue;
      const attempt = Number(row.attempt);
      if (attempt < best) continue;
      best = attempt;
      found = String(row.cli_session_id);
    }
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Runs the configured gates in the worktree, lint first. A failed gate goes back to the builder as `fix-1`, then
 * `fix-2`, and every gate runs again from lint. The third failure leaves the run `needs_human` and throws
 * `gates_failed`. Returns whether a fix step ran, so the caller can save the diff again.
 */
export async function runGating(options: RunGatingOptions): Promise<{ fixed: boolean }> {
  const { env, deps, log, reader, repo, ticket, runId, worktree, cost } = options;
  const context = { env, deps, log, reader };
  const gates = configuredGates(options.config);
  const cwd = join(worktree, options.config.gates_cwd);
  transition(context, runId, 'gating');

  async function oneRound(): Promise<FailedGate | undefined> {
    for (const gate of gates) {
      const result = await runGate({
        env,
        log,
        reader,
        repo,
        ticket,
        runId,
        gate: gate.name,
        command: gate.command,
        cwd,
        timeoutMs: Math.min(GATE_TIMEOUT_MS, remainingMs(context, runId, cost)),
        run: options.gateRun,
      });
      if (!result.ok) return { name: gate.name, note: result.note, output: result.output };
    }
    return undefined;
  }

  function stopFailed(failed: FailedGate): never {
    const next = `Gate gates.${failed.name} failed (${failed.note}). The run is needs_human. Verifiers, review and PR are not built yet.`;
    log.appendEvent({ run_id: runId, type: 'run_stop', status: 'needs_human', payload: { next } });
    writeReport({ env, log: reader, runId, worktreePath: worktree });
    throw new FactoryError({
      code: 'gates_failed',
      message: `Gates for ${ticket} failed on gates.${failed.name}: ${failed.note}.`,
      where: `gates.${failed.name}`,
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  async function oneFix(failed: FailedGate): Promise<void> {
    const decision = enterLoop(context, runId, 'fix');
    if (!decision.allowed) stopFailed(failed);
    const step: StepSpec = {
      stepId: `fix-${decision.count}`,
      role: 'builder',
      model: options.model,
      prompt: fixPrompt({ item: `gates.${failed.name}`, note: failed.note, output: failed.output }),
      readOnly: false,
    };
    const session = latestSession(reader, runId);
    if (session !== undefined) step.resumeSessionId = session;
    const outcome = await runSteps({
      ...context,
      runtime: options.runtime,
      runId,
      phase: 'gating',
      cwd: worktree,
      writeScope: options.writeScope,
      cost,
      steps: [step],
    });
    if (outcome.status !== 'gating') {
      throw new FactoryError({
        code: outcome.status === 'breach' ? 'fix_breach' : 'fix_stopped',
        message: `The fix step for ${ticket} stopped as ${outcome.status}.`,
        where: step.stepId,
        next: `Check the run with \`factory status ${ticket}\`.`,
        nextCommand: `factory status ${ticket}`,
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
    message: `Gates for ${ticket} ran past the third failure.`,
    where: 'gating',
    next: `Check the run with \`factory status ${ticket}\`.`,
  });
}
