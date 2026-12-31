import { afterEach, describe, expect, test } from 'vitest';

import { enterLoop, type LoopKind } from '../../src/run-state/loops.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

const KINDS: readonly LoopKind[] = ['fix', 'verify_fail', 'revision'];

describe('every retry or loop has a hard limit: loops', () => {
  test('a third fix, verify-fail or revision loop is refused as needs_human', () => {
    for (const kind of KINDS) {
      const state = runStateFixture();
      state.arrange('verifying');

      expect(enterLoop(state.context, 'run-1', kind, 2), kind).toEqual({ allowed: true, count: 1 });
      expect(enterLoop(state.context, 'run-1', kind, 2), kind).toEqual({ allowed: true, count: 2 });
      expect(state.status(), kind).toBe('verifying');
      expect(enterLoop(state.context, 'run-1', kind, 2), kind).toEqual({ allowed: false, count: 3 });

      expect(state.status(), kind).toBe('needs_human');
    }
  });

  test('the limit is the one passed, and a limit of 0 refuses the first loop', () => {
    const state = runStateFixture();
    state.arrange('verifying');

    expect(enterLoop(state.context, 'run-1', 'fix', 3)).toEqual({ allowed: true, count: 1 });
    expect(enterLoop(state.context, 'run-1', 'review', 0)).toEqual({ allowed: false, count: 1 });

    expect(state.status()).toBe('needs_human');
  });
});

test('with several plan parts the loops of an earlier part do not count (FAC-329)', () => {
  const state = runStateFixture();
  const start = (part: number) =>
    state.fx.log.appendEvent({ run_id: 'run-1', type: 'part_started', payload: { part, total: 2, title: 'Piece', base_commit: 'abc' } });
  state.arrange('gating');
  start(1);
  expect(enterLoop(state.context, 'run-1', 'fix', 1)).toEqual({ allowed: true, count: 1 });
  start(2);
  expect(enterLoop(state.context, 'run-1', 'fix', 1)).toEqual({ allowed: true, count: 1 });
  expect(enterLoop(state.context, 'run-1', 'fix', 1)).toEqual({ allowed: false, count: 2 });
});
