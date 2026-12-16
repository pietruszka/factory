import { isJsonRecord, jsonText, type JsonRecord, type JsonValue } from '../platform/json.js';
import { permissionRefusal } from './permission-refusal.js';
import { createCliRuntime } from '../worker-runtime/cli-runtime.js';
import type { AdapterRuntimeOptions, StepRequest, WorkerRuntime } from '../worker-runtime/types.js';
import {
  RawStepInputSchema,
  coerceRawStepInput,
  finalizeStepResult,
  fallbackText,
  statusFromExit,
  withEstimatedCost,
  type StepResult,
} from './step-result.js';

function parseCursorPayload(stdout: string): JsonRecord | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return undefined;
  }

  const parsed: unknown = JSON.parse(trimmed);
  if (!isJsonRecord(parsed)) {
    return undefined;
  }
  if (parsed.type !== 'result') {
    return undefined;
  }
  return parsed;
}

export function parseCursorAgentStepResult(input: JsonValue, modelId?: string): StepResult {
  const parsedRaw = RawStepInputSchema.safeParse(input);
  if (!parsedRaw.success) {
    const raw = coerceRawStepInput(input);
    return finalizeStepResult(
      {
        status: 'malformed',
        text: fallbackText(raw),
        cost: 'cost_missing',
        cliVersion: raw.cliVersion,
      },
      raw,
    );
  }

  const raw = parsedRaw.data;
  const baseStatus = statusFromExit(raw);
  let usage: unknown;
  let text = fallbackText(raw);
  let sessionId: string | undefined;
  let status: StepResult['status'] = baseStatus;

  try {
    const payload = parseCursorPayload(raw.stdout);
    if (payload) {
      const result = jsonText.safeParse(payload.result);
      if (result.success) {
        text = result.data;
      }
      usage = payload.usage;
      const session = jsonText.safeParse(payload.session_id);
      if (session.success) {
        sessionId = session.data;
      }
      if (payload.is_error === true && status === 'ok') {
        status = 'exit_nonzero';
      }
    } else if (status === 'ok') {
      status = 'malformed';
    }
  } catch {
    if (status === 'ok') {
      status = 'malformed';
    }
  }

  const refusal = permissionRefusal(raw.stdout, raw.stderr);
  if (refusal !== undefined && !text.includes(refusal)) {
    text = `${text}\n${refusal}`.trim();
  }

  return finalizeStepResult(
    withEstimatedCost(
      {
        status,
        text,
        usage,
        cost: 'cost_missing',
        sessionId,
        cliVersion: raw.cliVersion,
      },
      modelId,
    ),
    raw,
  );
}

/** Program arguments for one Cursor agent step. The prompt comes last. */
function cursorAgentArgs(request: StepRequest): string[] {
  return [
    '-p',
    '--trust',
    ...(request.readOnly ? [] : ['--always-approve']),
    '--output-format',
    'json',
    ...(request.readOnly ? ['--mode', 'ask'] : []),
    '--model',
    request.model,
    ...(request.resumeSessionId === undefined ? [] : ['--resume', request.resumeSessionId]),
    request.prompt,
  ];
}

/** Runs the Cursor agent CLI as a WorkerRuntime, through the injected Spawner. */
export function createCursorAgentRuntime(options: AdapterRuntimeOptions): WorkerRuntime {
  return createCliRuntime(
    {
      id: 'cursor-agent',
      command: 'agent',
      capabilities: { resume: true, readOnly: true, structuredOutput: true },
      buildArgs: cursorAgentArgs,
      parse: parseCursorAgentStepResult,
    },
    options,
  );
}
