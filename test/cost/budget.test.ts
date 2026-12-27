import { afterEach, describe, expect, test } from 'vitest';

import { checkCaps, openBudget } from '../../src/cost/budget.js';
import { transition } from '../../src/run-state/transition.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { costOptions, MINUTE_MS } from '../support/cost.js';
import { eventsOf } from '../support/worktree-fixture.js';

afterEach(cleanupRunStateTest);

const BUDGET_NEXT =
  'The run spent $5.45 and reached its $5.00 cap. The worktree is kept. To continue, raise the cap explicitly: factory resume FE-123 --cap \'+$2\'.';

const TIMEOUT_NEXT =
  'The run used 31 min and reached its 30 min wall-clock cap. The worktree is kept. Dollars do not extend minutes. To continue, raise the wall-clock cap explicitly: factory resume FE-123 --minutes +15.';

const PLANNING_ABANDON =
  'Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.';

const PLANNING_BUDGET_NEXT = `The run spent $5.45 and reached its $5.00 cap. The worktree is kept. ${PLANNING_ABANDON}`;

function toAwaiting(state: RunStateFixture): void {
  transition(state.context, 'run-1', 'routing');
  transition(state.context, 'run-1', 'planning');
  transition(state.context, 'run-1', 'awaiting_approval');
}

function toBuilding(state: RunStateFixture): void {
  toAwaiting(state);
  transition(state.context, 'run-1', 'building');
}

function toPlanning(state: RunStateFixture): void {
  transition(state.context, 'run-1', 'routing');
  transition(state.context, 'run-1', 'planning');
}

describe('a budget enforces caps and reads the time that is left', () => {
  test('enforcing a run that spent $5.45 against a $5.00 cap returns budget and records the raise-the-cap stop', () => {
    const state = runStateFixture({ run: { cap_usd_effective: 5 } });
    toBuilding(state);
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
    toBuilding(state);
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

  test('remainingMs ignores time spent awaiting_approval', () => {
    const state = runStateFixture();
    state.fx.deps.advance(5 * MINUTE_MS);
    toAwaiting(state);
    state.fx.deps.advance(40 * MINUTE_MS);

    expect(openBudget(state.run, costOptions({ minutes: 30 })).remainingMs()).toBe(25 * MINUTE_MS);
    expect(checkCaps({ ...state.context, runId: 'run-1', minutes: 30 })).toMatchObject({
      kind: 'within',
      elapsedMs: 5 * MINUTE_MS,
    });
  });

  test('remainingMs ignores time spent awaiting_mockup_approval', () => {
    const state = runStateFixture({ run: { flow: 'C' } });
    state.fx.deps.advance(5 * MINUTE_MS);
    for (const to of ['routing', 'context', 'grilling', 'mockup', 'awaiting_mockup_approval'] as const) {
      transition(state.context, 'run-1', to);
    }
    state.fx.deps.advance(40 * MINUTE_MS);

    expect(openBudget(state.run, costOptions({ minutes: 30 })).remainingMs()).toBe(25 * MINUTE_MS);
  });

  test('time in building after an approval wait still counts toward the cap', () => {
    const state = runStateFixture();
    toAwaiting(state);
    state.fx.deps.advance(40 * MINUTE_MS);
    transition(state.context, 'run-1', 'building');
    state.fx.deps.advance(31 * MINUTE_MS);

    expect(openBudget(state.run, costOptions({ minutes: 30 })).enforce()).toBe('timeout');
    expect(eventsOf(state.fx.reader, 'run-1', 'run_stop').at(-1)?.payload).toMatchObject({
      elapsedMs: 31 * MINUTE_MS,
      next: TIMEOUT_NEXT,
    });
  });

  test('a planning budget stop names abandon then plan, not resume', () => {
    const state = runStateFixture({ run: { cap_usd_effective: 5 } });
    toPlanning(state);
    state.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'usage',
      step: 'plan',
      attempt: 1,
      cost_usd: 5.45,
      usage_source: 'reported',
    });

    const verdict = openBudget(state.run, costOptions({ minutes: 30 })).enforce();

    expect(verdict).toBe('budget');
    expect(eventsOf(state.fx.reader, 'run-1', 'run_stop').at(-1)?.payload).toEqual({
      spentUsd: 5.45,
      elapsedMs: 0,
      next: PLANNING_BUDGET_NEXT,
    });
  });

  test('a planning timeout with no plan.md keeps factory resume --minutes +15', () => {
    const state = runStateFixture();
    toPlanning(state);
    state.fx.deps.advance(31 * MINUTE_MS);

    const verdict = openBudget(state.run, costOptions({ minutes: 30 })).enforce();

    expect(verdict).toBe('timeout');
    expect(eventsOf(state.fx.reader, 'run-1', 'run_stop').at(-1)?.payload).toEqual({
      spentUsd: 0,
      elapsedMs: 31 * MINUTE_MS,
      next: TIMEOUT_NEXT,
    });
  });

  test('two approval waits after a revise both pause the cap clock', () => {
    const state = runStateFixture();
    toAwaiting(state);
    state.fx.deps.advance(20 * MINUTE_MS);
    transition(state.context, 'run-1', 'planning');
    state.fx.deps.advance(5 * MINUTE_MS);
    transition(state.context, 'run-1', 'awaiting_approval');
    state.fx.deps.advance(20 * MINUTE_MS);

    expect(openBudget(state.run, costOptions({ minutes: 30 })).remainingMs()).toBe(25 * MINUTE_MS);
  });
});
