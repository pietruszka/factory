import type { StepResult as ParserStepResult } from '../adapters/step-result.js';
import type { StepProcess, StepResult } from './types.js';

/** Maps an L2 parser result into the runtime result. A numeric cost the CLI reported becomes `costUsd`; a cost the parser estimated itself is dropped, so the core normaliser prices tokens from the config `rate_table`. */
export function toRuntimeStepResult(
  parsed: ParserStepResult,
  extra: { durationMs: number; processes: readonly StepProcess[] },
): StepResult {
  const fields: Partial<Pick<StepResult, 'parseError' | 'sessionId' | 'usage' | 'costUsd'>> = {};
  if (parsed.status === 'malformed') fields.parseError = 'the CLI output was not a valid result';
  if (parsed.sessionId !== undefined) fields.sessionId = parsed.sessionId;
  if (parsed.usage !== undefined) fields.usage = parsed.usage;
  if (typeof parsed.cost === 'number' && parsed.estimated !== true) fields.costUsd = parsed.cost;
  return {
    exitReason: parsed.status,
    rawText: parsed.text,
    ...fields,
    durationMs: extra.durationMs,
    processes: extra.processes,
  };
}
