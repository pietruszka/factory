import { z } from 'zod';

import type { EventLog } from '../event-log/open.js';
import type { JsonRecord } from '../platform/json.js';
import type { StepResult, WorkerRuntime } from '../worker-runtime/types.js';
import { replyValue } from './reviewing.js';

const MAX = 600;
const RULE = `root_cause must be one paragraph of 1 to ${MAX} characters with no line break`;

export const BUILD_OUTPUT_SCHEMA: JsonRecord = {
  type: 'object',
  required: ['root_cause'],
  properties: { root_cause: { type: 'string', minLength: 1, maxLength: MAX } },
};

const replySchema = z.object({
  root_cause: z.string().trim().min(1).max(MAX).regex(/^[^\r\n\u2028\u2029]*$/),
});

/** The builder's `root_cause`, or what is wrong with it. */
function readRootCause(result: StepResult): { text: string } | { problem: string } {
  const value = replyValue(result);
  if (value === undefined) return { problem: 'root_cause is missing: the reply has no JSON object' };
  const parsed = replySchema.safeParse(value);
  if (parsed.success) return { text: parsed.data.root_cause };
  const missing = parsed.error.issues.some((issue) => issue.code === 'invalid_type');
  return { problem: missing ? 'root_cause is missing' : RULE };
}

interface RootCauseReader {
  runtime: WorkerRuntime;
  /** Why the last reply was refused. */
  problem(): string | undefined;
}

/**
 * The runtime, except that a finished `build` step must reply with a root cause. A good one is stored as a `root_cause`
 * event before the step is done. A bad one makes the reply malformed, which the step runner sends back once.
 */
export function rootCauseRuntime(runtime: WorkerRuntime, log: EventLog): RootCauseReader {
  let problem: string | undefined;
  function judge(result: StepResult, runId: string, attempt: number): StepResult {
    problem = undefined;
    if (result.exitReason !== 'ok') return result;
    const read = readRootCause(result);
    if ('problem' in read) {
      problem = read.problem;
      return { ...result, exitReason: 'malformed', parseError: read.problem };
    }
    log.appendEvent({ run_id: runId, step: 'build', attempt, type: 'root_cause', status: 'ok', payload: { text: read.text } });
    return result;
  }
  return {
    problem: () => problem,
    runtime: {
      id: runtime.id,
      capabilities: () => runtime.capabilities(),
      detectVersion: () => runtime.detectVersion(),
      start(request) {
        const running = runtime.start(request);
        return {
          events: running.events,
          result: running.result.then((result) => judge(result, request.runId, request.attempt)),
          kill: () => running.kill(),
        };
      },
    },
  };
}
