import { describe, expect, it } from 'vitest';

import { formatTestRef, parseTestRef } from '../../src/platform/test-ref.js';

describe('test reference', () => {
  it('splits at the first separator', () => {
    expect(parseTestRef('test/a.test.ts::adds a row')).toEqual({ file: 'test/a.test.ts', name: 'adds a row' });
    expect(parseTestRef('test/a.test.ts::Todo::adds a row')).toEqual({ file: 'test/a.test.ts', name: 'Todo::adds a row' });
  });

  it('keeps the whole text as the file without a separator', () => {
    expect(parseTestRef('test/a.test.ts')).toEqual({ file: 'test/a.test.ts', name: '' });
  });

  it('formats a reference', () => {
    expect(formatTestRef('test/a.test.ts', 'adds a row')).toBe('test/a.test.ts::adds a row');
  });
});
