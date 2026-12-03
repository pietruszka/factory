import { describe, expect, test } from 'vitest';

import { evaluateShadowVerdict } from '../../src/plan/shadow-verdict.js';

type Input = Parameters<typeof evaluateShadowVerdict>[0];

const BASE: Input = {
  valid: true,
  criteriaCovered: true,
  allowedPaths: ['docs/readme.md'],
  blockingQuestions: [],
  runTier: 'T0',
  riskTiers: { T0: ['docs/**'], T1: ['src/**'], T2: ['secrets/**'] },
};
const QUESTION = 'Which file owns the heading?';

const verdictOf = (overrides: Partial<Input>) => evaluateShadowVerdict({ ...BASE, ...overrides });
const rowOf = (overrides: Partial<Input>, item: string) => verdictOf(overrides).rows.find((row) => row.item === item);
const tierRow = (overrides: Partial<Input>) => rowOf(overrides, 'paths_in_tier');

describe('shadow verdict', () => {
  test('shadow verdict rows', () => {
    expect(verdictOf({})).toEqual({
      wouldApprove: true,
      rows: [
        { item: 'front_matter', ok: true, note: 'valid' },
        { item: 'ac_map', ok: true, note: 'complete' },
        { item: 'paths_in_tier', ok: true, note: 'within tier' },
        { item: 'blocking_questions', ok: true, note: 'none' },
      ],
    });
    expect(tierRow({ runTier: 'T1' })).toEqual({ item: 'paths_in_tier', ok: true, note: 'within tier' });
    expect(tierRow({ runTier: 'T1', allowedPaths: ['src/**'] })).toEqual({ item: 'paths_in_tier', ok: true, note: 'within tier' });
    expect(tierRow({ allowedPaths: ['src/**'] })).toEqual({ item: 'paths_in_tier', ok: false, note: 'src/** is T1, above T0' });
    expect(tierRow({ allowedPaths: ['docs/readme.md', 'src/todos.ts'] })).toEqual({
      item: 'paths_in_tier',
      ok: false,
      note: 'src/todos.ts is T1, above T0',
    });
    expect(tierRow({ runTier: 'T1', allowedPaths: ['notes.txt'] })).toEqual({
      item: 'paths_in_tier',
      ok: false,
      note: 'notes.txt is T2, above T1',
    });
    expect(rowOf({ valid: false }, 'front_matter')).toEqual({ item: 'front_matter', ok: false, note: 'invalid' });
    expect(rowOf({ criteriaCovered: false }, 'ac_map')).toEqual({ item: 'ac_map', ok: false, note: 'a criterion has no check' });
    const blocked = verdictOf({ blockingQuestions: [QUESTION] });
    expect(blocked.wouldApprove).toBe(false);
    expect(blocked.rows.at(-1)).toEqual({ item: 'blocking_questions', ok: false, note: QUESTION });
  });
});
