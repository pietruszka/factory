import { describe, expect, test } from 'vitest';

import { estimateCost, normalizeUsageTokens, PRICE_TABLE } from '../../src/cost/price-table.js';

describe('estimateCost', () => {
  test('returns unknown when the model price is not known', () => {
    const result = estimateCost(
      {
        inputTokens: 1000,
        outputTokens: 200,
      },
      'gpt-5.3-codex-high',
    );

    expect(PRICE_TABLE['gpt-5.3-codex-high']?.inputPer1M).toBeNull();
    expect(result).toEqual(
      expect.objectContaining({
        kind: 'unknown',
        model: 'gpt-5.3-codex-high',
      }),
    );
  });

  test('estimates from input, output, and cache-read token usage when price exists', () => {
    const result = estimateCost(
      {
        inputTokens: 1_000_000,
        outputTokens: 2_000_000,
        cacheReadTokens: 3_000_000,
      },
      'claude-opus-5-5-high',
    );

    expect(result).toEqual({
      kind: 'estimated',
      estimated: true,
      model: 'claude-opus-5-5-high',
      usd: 44.6,
      missingPrices: [],
    });
  });

  test('returns unknown when usage shape is empty', () => {
    const result = estimateCost({}, 'claude-opus-5-5-high');
    expect(result).toEqual({
      kind: 'unknown',
      model: 'claude-opus-5-5-high',
    });
  });
});

describe('normalizeUsageTokens', () => {
  test('reads flat and nested cache token fields', () => {
    expect(normalizeUsageTokens({ input: 1, output: 2, cache: { read: 3, write: 4 } })).toStrictEqual({
      inputTokens: 1,
      outputTokens: 2,
      cacheReadTokens: 3,
      cacheWriteTokens: 4,
    });
  });

  test('ignores a cache value that is an array or a string', () => {
    const zeroCache = { inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

    expect(normalizeUsageTokens({ input: 1, cache: [5] })).toStrictEqual(zeroCache);
    expect(normalizeUsageTokens({ input: 1, cache: 'x' })).toStrictEqual(zeroCache);
  });

  test('returns null for a value that is not a usage object', () => {
    expect(normalizeUsageTokens(null)).toBeNull();
    expect(normalizeUsageTokens([])).toBeNull();
    expect(normalizeUsageTokens('x')).toBeNull();
    expect(normalizeUsageTokens({ other: 1 })).toBeNull();
  });

  test('returns null when the only token count is NaN', () => {
    expect(normalizeUsageTokens({ inputTokens: NaN })).toBeNull();
  });
});
