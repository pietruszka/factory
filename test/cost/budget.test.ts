import { afterEach, describe, expect, test } from 'vitest';

import { openBudget } from '../../src/cost/budget.js';
import { transition } from '../../src/run-state/transition.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';
import { costOptions, MINUTE_MS } from '../support/cost.js';
import { eventsOf } from '../support/worktree-fixture.js';

afterEach(cleanupRunStateTest);

const BUDGET_NEXT =
  'The run spent $5.45 and reached its $5.00 cap. The worktree is kept. To continue, raise the cap explicitly: factory resume FE-123 --cap \'+$2\'.';

const TIMEOUT_NEXT =
  'The run used 31 min and reached its 30 min wall-clock cap. The worktree is kept. To continue, raise the wall-clock cap explicitly: factory resume FE-123 --minutes +15.';

describe('a budget enforces caps and reads the time that is left', () => {
  test('enforcing a run that spent $5.45 against a $5.00 cap returns budget and records the raise-the-cap stop', () => {
    const state = runStateFixture({ run: { cap_usd_effective: 5 } });
    state.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'usage',
      step: 'implement',
      attempt: 1,
      cost_usd: 5.45,
      usage_source: 'reported',
    });

    const verdict = openBudget(state.run, costOptions({ minutes: 30 })).enforce();

    expect(verdict).toBe('budget');
    expect(state.status()).toBe('budget');
    expect(eventsOf(state.fx.reader, 'run-1', 'run_stop').at(-1)?.payload).toEqual({
      spentUsd: 5.45,
      elapsedMs: 0,
      next: BUDGET_NEXT,
    });
  });

  test('enforcing a run with 31 minutes of active time against a 30 minute cap returns timeout', () => {
    const state = runStateFixture();
    state.fx.deps.advance(31 * MINUTE_MS);

    const verdict = openBudget(state.run, costOptions({ minutes: 30 })).enforce();

    expect(verdict).toBe('timeout');
    expect(state.status()).toBe('timeout');
    expect(eventsOf(state.fx.reader, 'run-1', 'run_stop').at(-1)?.payload).toEqual({
      spentUsd: 0,
      elapsedMs: 31 * MINUTE_MS,
      next: TIMEOUT_NEXT,
    });
  });

  test('remainingMs ignores time spent stopped', () => {
    const state = runStateFixture();
    state.fx.deps.advance(5 * MINUTE_MS);
    transition(state.context, 'run-1', 'killed');
    state.fx.deps.advance(40 * MINUTE_MS);

    expect(openBudget(state.run, costOptions({ minutes: 30 })).remainingMs()).toBe(25 * MINUTE_MS);
  });

  test('remainingMs is 1 when active time is past the cap', () => {
    const state = runStateFixture();
    state.fx.deps.advance(31 * MINUTE_MS);

    expect(openBudget(state.run, costOptions({ minutes: 30 })).remainingMs()).toBe(1);
  });
});
