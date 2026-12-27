import { describe, expect, test } from 'vitest';

import type { Grill } from '../../src/refine/grill.js';
import { missingUiStates } from '../../src/refine/verify.js';

describe('missingUiStates', () => {
  test('only the acceptance criteria count, as whole words', () => {
    const grill = (text: string, how: string, risk: string): Grill => ({
      answers: [],
      defaults: [],
      questions: [],
      criteria: [{ text, check: 'test', how }],
      risks: [risk],
      out_of_scope: [],
      ui: true,
    });
    expect(missingUiStates(grill('Empty and errors are shown.', 'Look while Loading.', 'None.'))).toEqual([]);
    expect(missingUiStates(grill('The list is emptied while downloading.', 'Look.', 'empty, loading, error'))).toEqual(['empty', 'loading', 'error']);
  });
});
