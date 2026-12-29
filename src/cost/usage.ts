import { isJsonValue, jsonFinite } from '../platform/json.js';
import type { StepResult } from '../worker-runtime/types.js';
import { estimateCost, normalizeUsageTokens, reportedUsageColumns } from './price-table.js';
import type { CostOptions, UsageField, UsageSource } from './types.js';

export interface NormaliseUsageOptions {
  result: Pick<StepResult, 'usage' | 'costUsd'>;
  model: string;
  rateTable: CostOptions['rateTable'];
  expectedUsage: readonly UsageField[];
}

export type UsageOutcome =
  /** A dollar figure was produced and is flagged `reported` or `estimated`. A reported `0` is a figure. */
  | { kind: 'priced'; costUsd: number; usageSource: UsageSource }
  /** Nothing was expected and nothing was reported: no dollar figure is invented. */
  | { kind: 'unpriced' }
  /** An expected field is absent, or tokens cannot be priced. The step must end as `cost_missing`. */
  | { kind: 'missing'; fields: readonly string[] };

/**
 * Turns the usage of a finished step into a flagged dollar figure, or `missing`. An expected field that is
 * absent is missing. A numeric reported cost (including 0) is `reported`. Otherwise reported tokens are priced
 * with the config `rate_table` and are `estimated`; tokens that cannot be priced are missing, never a zero.
 */
export function normaliseUsage({ result, model, rateTable, expectedUsage }: NormaliseUsageOptions): UsageOutcome {
  const usage = isJsonValue(result.usage) ? result.usage : null;
  const tokens = normalizeUsageTokens(usage);
  const parsedCost = jsonFinite.safeParse(result.costUsd);
  const reported = parsedCost.success ? parsedCost.data : undefined;
  const absent = expectedUsage.filter((field) => (field === 'tokens' ? tokens === null : reported === undefined));
  if (absent.length > 0) {
    return { kind: 'missing', fields: absent };
  }
  if (reported !== undefined) {
    return { kind: 'priced', costUsd: reported, usageSource: 'reported' };
  }
  if (tokens === null) {
    return { kind: 'unpriced' };
  }
  const estimate = estimateCost(usage, model, rateTable);
  return estimate.kind === 'estimated'
    ? { kind: 'priced', costUsd: estimate.usd, usageSource: 'estimated' }
    : { kind: 'missing', fields: estimate.missingPrices ?? [`rate_table.${model}`] };
}

const TOKEN_KEYS = [
  ['input_tokens', 'inputTokens'],
  ['output_tokens', 'outputTokens'],
  ['cache_read_tokens', 'cacheReadTokens'],
  ['cache_write_tokens', 'cacheWriteTokens'],
  ['reasoning_tokens', 'reasoningTokens'],
] as const;

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/**
 * The usage of a step that made several model calls. A call that reported neither cost nor tokens adds nothing, as in
 * the run's own sum. When a call that ended `ok` reported only one of the two, the other is left out of the total, so a
 * gap never counts as zero. A call that failed or was cut counts when it reported.
 */
export function sumUsage(calls: ReadonlyArray<Pick<StepResult, 'exitReason' | 'usage' | 'costUsd'>>): Pick<StepResult, 'usage' | 'costUsd'> {
  const read = calls.flatMap(({ exitReason, usage, costUsd }) => {
    const cost = jsonFinite.safeParse(costUsd).data;
    const tokens = isJsonValue(usage) && normalizeUsageTokens(usage) !== null ? reportedUsageColumns(usage) : undefined;
    return cost === undefined && tokens === undefined ? [] : [{ ok: exitReason === 'ok', cost, tokens }];
  });
  const total: Pick<StepResult, 'usage' | 'costUsd'> = {};
  const costs = read.flatMap(({ cost }) => cost ?? []);
  if (costs.length > 0 && !read.some(({ ok, cost }) => ok && cost === undefined)) total.costUsd = sum(costs);
  const tokens = read.flatMap((call) => call.tokens ?? []);
  if (tokens.length > 0 && !read.some((call) => call.ok && call.tokens === undefined)) {
    total.usage = Object.fromEntries(
      TOKEN_KEYS.flatMap(([column, key]) => {
        const counts = tokens.flatMap((row) => row[column] ?? []);
        return counts.length === 0 ? [] : [[key, sum(counts)]];
      }),
    );
  }
  return total;
}
