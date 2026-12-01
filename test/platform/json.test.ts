import { describe, expect, test } from 'vitest';

import { isJsonRecord } from '../../src/platform/json.js';

describe('isJsonRecord', () => {
  test('accepts an object and rejects null, an array and a scalar', () => {
    expect(isJsonRecord({})).toBe(true);
    expect(isJsonRecord({ a: 1 })).toBe(true);
    expect(isJsonRecord(null)).toBe(false);
    expect(isJsonRecord([])).toBe(false);
    expect(isJsonRecord('x')).toBe(false);
    expect(isJsonRecord(1)).toBe(false);
  });

  test('keeps accepting a class instance, as the guards it replaces did', () => {
    expect(isJsonRecord(new Map())).toBe(true);
  });

  test('accepts a String wrapper and a Date', () => {
    expect(isJsonRecord(new String('s'))).toBe(true);
    expect(isJsonRecord(new Date(0))).toBe(true);
  });
});
