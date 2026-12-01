import { z } from 'zod';

import { estimateCost } from '../cost/price-table.js';
import { isJsonRecord, isJsonValue, jsonInt, jsonText, type JsonValue } from '../platform/json.js';

export const RawStepInputSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().int().nullable(),
  timedOut: z.boolean().default(false),
  cliVersion: z.string(),
});

export type RawStepInput = z.infer<typeof RawStepInputSchema>;

const StepResultSchema = z.strictObject({
  status: z.enum(['ok', 'malformed', 'timeout', 'exit_nonzero']),
  text: z.string(),
  usage: z.unknown().optional(),
  cost: z.union([z.number(), z.literal('cost_missing')]),
  estimated: z.literal(true).optional(),
  sessionId: z.string().optional(),
  cliVersion: z.string(),
  raw: RawStepInputSchema,
});

export type StepResult = z.infer<typeof StepResultSchema>;
export type StepResultStatus = StepResult['status'];

function coerceString(value: JsonValue | undefined): string {
  const parsed = jsonText.safeParse(value);
  return parsed.success ? parsed.data : '';
}

function coerceExitCode(value: JsonValue | undefined): number | null {
  const parsed = jsonInt.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function coerceTimedOut(value: JsonValue | undefined): boolean {
  return value === true;
}

export function coerceRawStepInput(input: JsonValue): RawStepInput {
  if (isJsonRecord(input)) {
    return {
      stdout: coerceString(input.stdout),
      stderr: coerceString(input.stderr),
      exitCode: coerceExitCode(input.exitCode),
      timedOut: coerceTimedOut(input.timedOut),
      cliVersion: coerceString(input.cliVersion),
    };
  }

  return {
    stdout: '',
    stderr: '',
    exitCode: null,
    timedOut: false,
    cliVersion: '',
  };
}

export function fallbackText(raw: RawStepInput): string {
  const output = `${raw.stdout}\n${raw.stderr}`.trim();
  return output;
}

export function statusFromExit(raw: RawStepInput): StepResultStatus {
  if (raw.timedOut) {
    return 'timeout';
  }
  return raw.exitCode !== 0 ? 'exit_nonzero' : 'ok';
}

interface FinalizeCandidate {
  status: StepResultStatus;
  text: string;
  usage?: unknown;
  cost: number | 'cost_missing';
  estimated?: true;
  sessionId?: string;
  cliVersion: string;
}

export function withEstimatedCost(candidate: FinalizeCandidate, modelId?: string): FinalizeCandidate {
  if (!modelId || candidate.cost !== 'cost_missing' || candidate.usage === undefined || !isJsonValue(candidate.usage)) {
    return candidate;
  }
  const estimate = estimateCost(candidate.usage, modelId);
  if (estimate.kind !== 'estimated') {
    return candidate;
  }

  return {
    ...candidate,
    cost: estimate.usd,
    estimated: true,
  };
}

export function finalizeStepResult(candidate: FinalizeCandidate, raw: RawStepInput): StepResult {
  const validated = StepResultSchema.safeParse({
    ...candidate,
    raw,
  });
  if (validated.success) {
    return validated.data;
  }

  return {
    status: 'malformed',
    text: fallbackText(raw),
    cost: 'cost_missing',
    cliVersion: raw.cliVersion,
    raw,
  };
}
