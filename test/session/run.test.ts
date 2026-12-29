import { afterEach, expect, test } from 'vitest';

import { advanceRunTo } from '../../src/session/run.js';
import { errorFields, thrownBy } from '../support/event-log.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

test('moving a building run to gating returns gating and records one run_status', () => {
  const state = runStateFixture();
  state.arrange('building');

  state.run.transition('gating');

  expect(state.run.status()).toBe('gating');
  expect(state.rows("SELECT type, status, payload_json FROM events WHERE run_id = 'run-1' AND type = 'run_status'")).toEqual([
    { type: 'run_status', status: 'gating', payload_json: '{"from":"building","to":"gating"}' },
  ]);
});

test('moving a gating run to gating adds no event', () => {
  const state = runStateFixture();
  state.arrange('gating');

  state.run.transition('gating');

  expect(state.run.status()).toBe('gating');
  expect(state.rows("SELECT type FROM events WHERE run_id = 'run-1'")).toEqual([]);
});

test('moving a passed run to building is refused as illegal_transition and the status stays passed', () => {
  const state = runStateFixture();
  state.arrange('passed');

  const error = errorFields(thrownBy(() => state.run.transition('building')));

  expect(error).toEqual({
    isFactoryError: true,
    code: 'illegal_transition',
    message: 'Run run-1 cannot move from passed to building.',
    where: 'runs.status (run-1)',
    next: 'A run in passed is final. Start a new run for the ticket instead.',
    exitCode: 2,
  });
  expect(state.run.status()).toBe('passed');
});

test('a third fix loop is refused, the run becomes needs_human, and no third loop event is recorded', () => {
  const state = runStateFixture();

  expect(state.run.enterLoop('fix', 2)).toEqual({ allowed: true, count: 1 });
  expect(state.run.enterLoop('fix', 2)).toEqual({ allowed: true, count: 2 });
  expect(state.run.enterLoop('fix', 2)).toEqual({ allowed: false, count: 3 });
  expect(state.run.status()).toBe('needs_human');
  expect(state.rows("SELECT payload_json FROM events WHERE run_id = 'run-1' AND type = 'loop'")).toEqual([
    { payload_json: '{"kind":"fix"}' },
    { payload_json: '{"kind":"fix"}' },
  ]);
});

test('advanceRunTo from building to verifying walks gating then verifying', () => {
  const state = runStateFixture();
  state.arrange('building');

  advanceRunTo(state.run, 'verifying');

  expect(state.run.status()).toBe('verifying');
  expect(state.rows("SELECT status, payload_json FROM events WHERE run_id = 'run-1' AND type = 'run_status' ORDER BY id")).toEqual([
    { status: 'gating', payload_json: '{"from":"building","to":"gating"}' },
    { status: 'verifying', payload_json: '{"from":"gating","to":"verifying"}' },
  ]);
});

test('advanceRunTo on flow E from awaiting_approval to building walks reproducing then building', () => {
  const state = runStateFixture({ run: { flow: 'E' } });
  state.arrange('awaiting_approval');

  advanceRunTo(state.run, 'building');

  expect(state.run.status()).toBe('building');
  expect(state.rows("SELECT status, payload_json FROM events WHERE run_id = 'run-1' AND type = 'run_status' ORDER BY id")).toEqual([
    { status: 'reproducing', payload_json: '{"from":"awaiting_approval","to":"reproducing"}' },
    { status: 'building', payload_json: '{"from":"reproducing","to":"building"}' },
  ]);
});

test('advanceRunTo with an earlier or current phase writes nothing', () => {
  const state = runStateFixture();
  state.arrange('verifying');

  advanceRunTo(state.run, 'building');
  advanceRunTo(state.run, 'verifying');

  expect(state.run.status()).toBe('verifying');
  expect(state.rows("SELECT type FROM events WHERE run_id = 'run-1' AND type = 'run_status'")).toEqual([]);
});

test('baseCommit returns the base_commit abc123 stored on the row', () => {
  const state = runStateFixture();
  state.fx.log.updateRunBaseCommit('run-1', 'abc123');

  expect(state.run.baseCommit()).toBe('abc123');
});

test('getRun run-9 throws run_not_found', () => {
  const state = runStateFixture();

  expect(errorFields(thrownBy(() => state.session.getRun('run-9')))).toEqual({
    isFactoryError: true,
    code: 'run_not_found',
    message: 'There is no run run-9 in the event log.',
    where: 'run-9',
    next: 'Pass the run_id of a run that was recorded in the event log.',
    exitCode: 2,
  });
});
