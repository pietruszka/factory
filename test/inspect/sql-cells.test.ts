import { describe, expect, test } from 'vitest';

import { textCell, wholeNumber } from '../../src/inspect/sql-cells.js';

describe('textCell', () => {
  test('returns a non-empty string unchanged', () => {
    expect(textCell('abc')).toBe('abc');
  });

  test('returns a whitespace-only string unchanged', () => {
    expect(textCell(' ')).toBe(' ');
  });

  test('returns null for an empty string, null, undefined, and non-strings', () => {
    expect(textCell('')).toBe(null);
    expect(textCell(null)).toBe(null);
    expect(textCell(undefined)).toBe(null);
    expect(textCell(1)).toBe(null);
    expect(textCell(0)).toBe(null);
    expect(textCell(1.5)).toBe(null);
    expect(textCell(Number.NaN)).toBe(null);
    expect(textCell(Number.POSITIVE_INFINITY)).toBe(null);
    expect(textCell(Number.NEGATIVE_INFINITY)).toBe(null);
    expect(textCell(1n)).toBe(null);
    expect(textCell(new Uint8Array([1, 2]))).toBe(null);
  });
});

describe('wholeNumber', () => {
  test('returns finite numbers unchanged, including non-integers', () => {
    expect(wholeNumber(1)).toBe(1);
    expect(wholeNumber(0)).toBe(0);
    expect(wholeNumber(-3)).toBe(-3);
    expect(wholeNumber(1.5)).toBe(1.5);
  });

  test('converts a bigint with Number()', () => {
    expect(wholeNumber(1n)).toBe(1);
    expect(wholeNumber(0n)).toBe(0);
    expect(wholeNumber(9007199254740993n)).toBe(9007199254740992);
  });

  test('returns null for strings, null, undefined, non-finite numbers, and blobs', () => {
    expect(wholeNumber('1')).toBe(null);
    expect(wholeNumber('')).toBe(null);
    expect(wholeNumber(null)).toBe(null);
    expect(wholeNumber(undefined)).toBe(null);
    expect(wholeNumber(Number.NaN)).toBe(null);
    expect(wholeNumber(Number.POSITIVE_INFINITY)).toBe(null);
    expect(wholeNumber(Number.NEGATIVE_INFINITY)).toBe(null);
    expect(wholeNumber(new Uint8Array([1, 2]))).toBe(null);
  });
});
