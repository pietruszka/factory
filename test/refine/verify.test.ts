import { describe, expect, test } from 'vitest';

import { missingUiStates } from '../../src/refine/verify.js';

describe('missingUiStates', () => {
  test('only the acceptance criteria count, as whole words', () => {
    const file = (criteria: string, risks: string) => `# Refined\n\n## Acceptance criteria\n\n${criteria}\n\n## Open risks\n\n${risks}\n`;
    expect(missingUiStates(file('1. [test] Empty, Loading and errors are shown.', '- None.'))).toEqual([]);
    expect(missingUiStates(file('1. [test] The list is emptied while downloading.', '- empty, loading, error'))).toEqual(['empty', 'loading', 'error']);
  });
});
