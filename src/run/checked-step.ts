import { internal } from '../platform/errors.js';
import type { JsonValue } from '../platform/json.js';
import type { RunStepsOutcome } from '../run-state/step-runner.js';
import type { Run } from '../session/run.js';
import type { StepResult, WorkerRuntime } from '../worker-runtime/types.js';
import { replyValue } from './reviewing.js';
import { stopStage } from './stage-stop.js';

export type ReplyRead<T> = { ok: true; value: T } | { ok: false; parseError: string };

/** The runtime, except that a finished reply is read by `read` before the step runner sees it. */
export function checkedRuntime<T>(runtime: WorkerRuntime, read: (value: JsonValue | undefined) => ReplyRead<T>, stored: T[]): WorkerRuntime {
  const judge = (result: StepResult): StepResult => {
    if (result.exitReason !== 'ok') return result;
    const parsed = read(replyValue(result));
    if (!parsed.ok) return { ...result, exitReason: 'malformed', parseError: parsed.parseError };
    stored.push(parsed.value);
    return result;
  };
  return {
    id: runtime.id,
    capabilities: () => runtime.capabilities(),
    detectVersion: () => runtime.detectVersion(),
    start: (request) => {
      const running = runtime.start(request);
      return { events: running.events, result: running.result.then(judge), kill: () => running.kill() };
    },
  };
}

/** The reply of a flow C step, or the refusal that names how the step stopped. */
export function stepReply<T>(input: {
  run: Run;
  outcome: RunStepsOutcome;
  stored: readonly T[];
  phase: string;
  stepId: string;
}): T {
  const { run, outcome, stored, phase, stepId } = input;
  const { ticket } = run;
  if (outcome.status !== phase) {
    const breach = outcome.status === 'breach';
    stopStage(run, outcome.status, {
      code: 'refine',
      name: stepId,
      where: stepId,
      next: {
        next: breach
          ? `Read factory status ${ticket}, then run factory refine ${ticket} again.`
          : `Abandon it with factory abandon ${ticket}, then run factory refine ${ticket} again.`,
        nextCommand: breach ? `factory status ${ticket}` : `factory abandon ${ticket}`,
      },
    });
  }
  const value = stored.at(-1);
  if (value === undefined) {
    throw internal({
      code: 'internal_error',
      message: `The ${stepId} step for ${ticket} finished without a reply.`,
      where: stepId,
      next: `Check the run with \`factory status ${ticket}\`.`,
    });
  }
  return value;
}
