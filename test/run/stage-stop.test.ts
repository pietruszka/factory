import { afterEach, expect, test } from 'vitest';

import { stopStage } from '../../src/run/stage-stop.js';
import { stop } from '../../src/session/run.js';
import { errorFields, thrownBy } from '../support/event-log.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

const FIX = { code: 'fix', name: 'fix', where: 'fix-1' };
const stops = (state: RunStateFixture): unknown[] =>
  state.rows("SELECT payload_json FROM events WHERE type = 'run_stop' ORDER BY id").map((row) => JSON.parse(String(row.payload_json)));

test('a second stop after a resume saves its own next step', () => {
  const state = runStateFixture();
  state.arrange('gating');
  stop(state.run, 'needs_human', { next: 'Fix the diff first.' });
  state.run.transition('gating');
  state.run.transition('needs_human');

  thrownBy(() => stopStage(state.run, 'needs_human', FIX));

  expect(stops(state)).toEqual([{ next: 'Fix the diff first.' }, { next: 'factory resume FE-123' }]);
});

test('a stop that was saved before the status changed keeps its next step', () => {
  const state = runStateFixture();
  state.arrange('verifying');
  state.run.transition('reviewing');
  state.context.log.appendEvent({ run_id: 'run-1', type: 'run_stop', status: 'cost_missing', payload: { next: 'Fix the rate table.' } });
  state.run.transition('cost_missing');

  thrownBy(() => stopStage(state.run, 'cost_missing', FIX));

  expect(stops(state)).toEqual([{ next: 'Fix the rate table.' }]);
});

test.each([
  ['gating', 'timeout', 'factory resume FE-123 --minutes +15'],
  ['gating', 'breach', 'factory run FE-123'],
  ['planning', 'killed', 'Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.'],
  ['planning', 'timeout', 'factory resume FE-123 --minutes +15'],
] as const)('a stop in %s as %s saves "%s"', (phase, status, next) => {
  const state = runStateFixture();
  state.arrange(phase);
  state.run.transition(status);

  const error = errorFields(thrownBy(() => stopStage(state.run, status, FIX)));

  expect(stops(state)).toEqual([{ next }]);
  expect(error).toMatchObject({
    code: status === 'breach' ? 'fix_breach' : 'fix_stopped',
    message: `The fix step for FE-123 stopped as ${status}.`,
    exitCode: status === 'breach' ? 3 : 1,
  });
});
