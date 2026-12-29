import { afterEach, expect, test } from 'vitest';

import { latestBuilderSession } from '../../src/run/builder-session.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

test('the latest builder session is the last fix by number, and its last attempt', () => {
  const state = runStateFixture();
  const steps: ReadonlyArray<readonly [string, number]> = [['fix-10', 1], ['fix-10', 2], ['fix-9', 1], ['build', 3], ['review-1', 1]];
  for (const [step, attempt] of steps) {
    state.fx.log.upsertStep({ run_id: 'run-1', step, attempt, role: 'builder', status: 'done', cli_session_id: `${step}-${attempt}` });
  }

  expect(latestBuilderSession(state.context.reader, 'run-1')).toBe('fix-10-2');

  state.fx.log.upsertStep({ run_id: 'run-1', step: 'verify-fix-1', attempt: 1, role: 'builder', status: 'done', cli_session_id: 'verify' });
  expect(latestBuilderSession(state.context.reader, 'run-1')).toBe('verify');
});
