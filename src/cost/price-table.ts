import { z } from 'zod';

import { isJsonRecord, jsonFinite, type JsonValue } from '../platform/json.js';

interface ModelPrice {
  inputPer1M: number | null;
  outputPer1M: number | null;
  cacheReadPer1M: number | null;
  cacheWritePer1M: number | null;
  sourceUrl: string;
  sourceDate: string;
  sourceNote: string;
}

export interface NormalizedUsageTokens {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type CostEstimate =
  | {
      kind: 'estimated';
      estimated: true;
      model: string;
      usd: number;
      missingPrices: [];
    }
  | {
      kind: 'unknown';
      model: string;
      missingPrices?: Array<'inputPer1M' | 'outputPer1M' | 'cacheReadPer1M' | 'cacheWritePer1M'>;
    };

// Sources captured from Cursor public docs with curl on 2026-11-21.
interface PriceByModel {
  readonly [model: string]: ModelPrice;
}

export const PRICE_TABLE: PriceByModel = {
  'gpt-5.3-codex-high': {
    inputPer1M: null,
    outputPer1M: null,
    cacheReadPer1M: null,
    cacheWritePer1M: null,
    sourceUrl: 'https://cursor.com/docs/models',
    sourceDate: '2026-11-21',
    sourceNote: 'Model ID not listed by this exact name in the published pricing table.',
  },
  'claude-opus-5-5-high': {
    inputPer1M: 4,
    outputPer1M: 20,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 5,
    sourceUrl: 'https://cursor.com/docs/models',
    sourceDate: '2026-11-21',
    sourceNote: 'Mapped from the table row named "Claude Opus 5.5".',
  },
};

function toFiniteNumber(value: JsonValue | undefined): number | undefined {
  const parsed = jsonFinite.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function normalizeUsageTokens(usage: JsonValue): NormalizedUsageTokens | null {
  if (!isJsonRecord(usage)) {
    return null;
  }

  const record = usage;
  const cache = isJsonRecord(record.cache) ? record.cache : {};

  const inputTokensValue = toFiniteNumber(record.inputTokens) ?? toFiniteNumber(record.input);
  const outputTokensValue = toFiniteNumber(record.outputTokens) ?? toFiniteNumber(record.output);
  const reasoningTokensValue = toFiniteNumber(record.reasoningTokens) ?? toFiniteNumber(record.reasoning);
  const cacheReadTokensValue =
    toFiniteNumber(record.cacheReadTokens) ?? toFiniteNumber(cache.read) ?? toFiniteNumber(cache.input);
  const cacheWriteTokensValue =
    toFiniteNumber(record.cacheWriteTokens) ?? toFiniteNumber(cache.write) ?? toFiniteNumber(cache.output);

  const hasKnownTokenField =
    inputTokensValue !== undefined ||
    outputTokensValue !== undefined ||
    reasoningTokensValue !== undefined ||
    cacheReadTokensValue !== undefined ||
    cacheWriteTokensValue !== undefined;
  if (!hasKnownTokenField) {
    return null;
  }

  const inputTokens = inputTokensValue ?? 0;
  const outputTokens = (outputTokensValue ?? 0) + (reasoningTokensValue ?? 0);
  const cacheReadTokens = cacheReadTokensValue ?? 0;
  const cacheWriteTokens = cacheWriteTokensValue ?? 0;

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
  };
}

/** Present token and context columns. A missing component is omitted, not stored as 0. Reasoning is not folded into output. */
export interface ReportedUsageColumns {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  reasoning_tokens?: number;
  context_used?: number;
  context_window?: number;
}

/** Columns for a priced usage row. Present finite counts only. Does not fold reasoning into output or turn a missing count into 0. */
export function reportedUsageColumns(usage: JsonValue): ReportedUsageColumns {
  if (!isJsonRecord(usage)) return {};
  const cache = isJsonRecord(usage.cache) ? usage.cache : {};
  const columns: ReportedUsageColumns = {};
  const input = toFiniteNumber(usage.inputTokens) ?? toFiniteNumber(usage.input);
  const output = toFiniteNumber(usage.outputTokens) ?? toFiniteNumber(usage.output);
  const reasoning = toFiniteNumber(usage.reasoningTokens) ?? toFiniteNumber(usage.reasoning);
  const cacheRead = toFiniteNumber(usage.cacheReadTokens) ?? toFiniteNumber(cache.read) ?? toFiniteNumber(cache.input);
  const cacheWrite = toFiniteNumber(usage.cacheWriteTokens) ?? toFiniteNumber(cache.write) ?? toFiniteNumber(cache.output);
  if (input !== undefined) columns.input_tokens = input;
  if (output !== undefined) columns.output_tokens = output;
  if (reasoning !== undefined) columns.reasoning_tokens = reasoning;
  if (cacheRead !== undefined) columns.cache_read_tokens = cacheRead;
  if (cacheWrite !== undefined) columns.cache_write_tokens = cacheWrite;
  const contextCount = z.number().int().nonnegative();
  const used = contextCount.safeParse(usage.context_used);
  const window = contextCount.safeParse(usage.context_window);
  if (used.success) columns.context_used = used.data;
  if (window.success) columns.context_window = window.data;
  return columns;
}

function needsKnownRate(tokens: number, rate: number | null): boolean {
  return tokens > 0 && rate === null;
}

function usdFromTokens(tokens: number, per1M: number): number {
  return (tokens / 1_000_000) * per1M;
}

/** The four rates of a model, as in the built-in table and in the config `rate_table`. */
export type Rates = Pick<ModelPrice, 'inputPer1M' | 'outputPer1M' | 'cacheReadPer1M' | 'cacheWritePer1M'>;

/** Prices reported tokens with `table` (the built-in table by default; the core wrapper passes the config `rate_table`). */
export function estimateCost(usage: JsonValue, model: string, table: Readonly<Record<string, Rates>> = PRICE_TABLE): CostEstimate {
  const pricing = table[model];
  if (!pricing) {
    return { kind: 'unknown', model };
  }

  const tokens = normalizeUsageTokens(usage);
  if (!tokens) {
    return { kind: 'unknown', model };
  }

  const missingPrices: Array<'inputPer1M' | 'outputPer1M' | 'cacheReadPer1M' | 'cacheWritePer1M'> = [];
  if (needsKnownRate(tokens.inputTokens, pricing.inputPer1M)) {
    missingPrices.push('inputPer1M');
  }
  if (needsKnownRate(tokens.outputTokens, pricing.outputPer1M)) {
    missingPrices.push('outputPer1M');
  }
  if (needsKnownRate(tokens.cacheReadTokens, pricing.cacheReadPer1M)) {
    missingPrices.push('cacheReadPer1M');
  }
  if (needsKnownRate(tokens.cacheWriteTokens, pricing.cacheWritePer1M)) {
    missingPrices.push('cacheWritePer1M');
  }
  if (missingPrices.length > 0) {
    return { kind: 'unknown', model, missingPrices };
  }

  const inputCost = pricing.inputPer1M ? usdFromTokens(tokens.inputTokens, pricing.inputPer1M) : 0;
  const outputCost = pricing.outputPer1M ? usdFromTokens(tokens.outputTokens, pricing.outputPer1M) : 0;
  const cacheReadCost = pricing.cacheReadPer1M ? usdFromTokens(tokens.cacheReadTokens, pricing.cacheReadPer1M) : 0;
  const cacheWriteCost = pricing.cacheWritePer1M
    ? usdFromTokens(tokens.cacheWriteTokens, pricing.cacheWritePer1M)
    : 0;

  return {
    kind: 'estimated',
    estimated: true,
    model,
    usd: inputCost + outputCost + cacheReadCost + cacheWriteCost,
    missingPrices: [],
  };
}
