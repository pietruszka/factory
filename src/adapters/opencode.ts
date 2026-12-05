import { isJsonRecord, jsonFinite, jsonText, type JsonValue } from '../platform/json.js';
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

interface OpenCodeCache {
  read?: number;
  write?: number;
}

interface OpenCodeUsage {
  input?: number;
  output?: number;
  reasoning?: number;
  cache?: OpenCodeCache;
}

interface OpenCodeTokenTotals {
  input?: number;
  output?: number;
  reasoning?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

function toFiniteNumber(value: JsonValue | undefined): number | undefined {
  const parsed = jsonFinite.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function addToken(total: number | undefined, value: number | undefined): number | undefined {
  if (value === undefined) return total;
  return (total ?? 0) + value;
}

function readStepTokens(tokens: JsonValue): OpenCodeTokenTotals {
  if (!isJsonRecord(tokens)) return {};
  const cache = isJsonRecord(tokens.cache) ? tokens.cache : {};
  return {
    input: toFiniteNumber(tokens.input),
    output: toFiniteNumber(tokens.output),
    reasoning: toFiniteNumber(tokens.reasoning),
    cacheRead: toFiniteNumber(cache.read),
    cacheWrite: toFiniteNumber(cache.write),
  };
}

function usageFromTotals(totals: OpenCodeTokenTotals): OpenCodeUsage | undefined {
  const usage: OpenCodeUsage = {};
  if (totals.input !== undefined) usage.input = totals.input;
  if (totals.output !== undefined) usage.output = totals.output;
  if (totals.reasoning !== undefined) usage.reasoning = totals.reasoning;
  const cache: OpenCodeCache = {};
  if (totals.cacheRead !== undefined) cache.read = totals.cacheRead;
  if (totals.cacheWrite !== undefined) cache.write = totals.cacheWrite;
  if (totals.cacheRead !== undefined || totals.cacheWrite !== undefined) usage.cache = cache;
  if (usage.input === undefined && usage.output === undefined && usage.reasoning === undefined && usage.cache === undefined) {
    return undefined;
  }
  return usage;
}

export function parseOpenCodeStepResult(input: JsonValue, modelId?: string): StepResult {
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
  let status: StepResult['status'] = baseStatus;
  // Text is tracked per step: multi-step runs (e.g. cursor-acp/ tool calls) emit tool-call JSON as
  // text in earlier steps, so the result text is the last step that produced any text.
  let text = '';
  let stepText = '';
  let sessionId: string | undefined;
  let errorText = '';
  let sawErrorEvent = false;
  let cost: number | 'cost_missing' = 'cost_missing';
  let sawStepFinish = false;
  let totalCost = 0;
  let hasCost = false;
  const usageTotals: OpenCodeTokenTotals = {};

  const lines = raw.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  try {
    for (const line of lines) {
      const event: unknown = JSON.parse(line);
      if (!isJsonRecord(event)) {
        continue;
      }

      const eventSession = jsonText.safeParse(event.sessionID);
      if (eventSession.success && eventSession.data.length > 0) {
        sessionId = eventSession.data;
      }

      // 2.x emits {"type":"error","sessionID":"","error":{"message":...}} with no part.
      if (event.type === 'error') {
        sawErrorEvent = true;
        const message = isJsonRecord(event.error) ? jsonText.safeParse(event.error.message) : undefined;
        if (message?.success) {
          errorText = message.data;
        }
      }

      // An array part passes the guard, as before; it has no fields, so every read below is undefined.
      const part = Array.isArray(event.part) ? {} : event.part;
      if (!isJsonRecord(part)) {
        continue;
      }

      const partSession = jsonText.safeParse(part.sessionID);
      if (partSession.success && partSession.data.length > 0) {
        sessionId = partSession.data;
      }
      if (event.type === 'step_start') {
        stepText = '';
      }
      const partText = jsonText.safeParse(part.text);
      if (event.type === 'text' && partText.success) {
        stepText += partText.data;
        text = stepText;
      }
      if (event.type === 'step_finish') {
        sawStepFinish = true;
        if (part.tokens !== undefined) {
          const stepTokens = readStepTokens(part.tokens);
          usageTotals.input = addToken(usageTotals.input, stepTokens.input);
          usageTotals.output = addToken(usageTotals.output, stepTokens.output);
          usageTotals.reasoning = addToken(usageTotals.reasoning, stepTokens.reasoning);
          usageTotals.cacheRead = addToken(usageTotals.cacheRead, stepTokens.cacheRead);
          usageTotals.cacheWrite = addToken(usageTotals.cacheWrite, stepTokens.cacheWrite);
        }
        const parsedCost = toFiniteNumber(part.cost);
        if (parsedCost !== undefined) {
          totalCost += parsedCost;
          hasCost = true;
        }
      }
    }
  } catch {
    if (status === 'ok') {
      status = 'malformed';
    }
  }

  if (status === 'ok' && (!sawStepFinish || sawErrorEvent)) {
    status = 'malformed';
  }

  if (!text) {
    text = errorText || raw.stderr.trim();
  }

  if (hasCost) {
    cost = totalCost;
  }
  const usage = usageFromTotals(usageTotals);

  return finalizeStepResult(
    withEstimatedCost(
      {
        status,
        text,
        usage,
        cost,
        sessionId,
        cliVersion: raw.cliVersion,
      },
      modelId,
    ),
    raw,
  );
}

/** Program arguments for one OpenCode step. Never `--auto`: it auto-approves permissions. The prompt comes last. */
function openCodeArgs(request: StepRequest): string[] {
  return [
    'run',
    '--format',
    'json',
    ...(request.readOnly ? ['--agent', 'plan'] : []),
    '--model',
    request.model,
    ...(request.resumeSessionId === undefined ? [] : ['--session', request.resumeSessionId]),
    request.prompt,
  ];
}

/** Runs the OpenCode CLI as a WorkerRuntime, through the injected Spawner. Never passes `--auto`. */
export function createOpenCodeRuntime(options: AdapterRuntimeOptions): WorkerRuntime {
  return createCliRuntime(
    {
      id: 'opencode',
      command: 'opencode',
      capabilities: { resume: true, readOnly: true, structuredOutput: true },
      buildArgs: openCodeArgs,
      parse: parseOpenCodeStepResult,
    },
    options,
  );
}
