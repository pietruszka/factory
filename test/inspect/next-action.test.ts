import { expect, test } from 'vitest';

import type { RunStatus } from '../../src/event-log/schema.js';
import { commandIn, nextActionOf } from '../../src/inspect/next-action.js';
import type { JsonValue } from '../../src/platform/json.js';
import { abandonThenPlan } from '../../src/run-state/pre-approval-next.js';

type Input = Parameters<typeof nextActionOf>[0];

const at = (type: string, payload: Record<string, JsonValue>, status: string | null = null) => ({ type, payload_json: JSON.stringify(payload), status });
const move = (from: RunStatus, to: RunStatus) => at('run_status', { from, to }, to);
const gate = (command: string, status: 'ok' | 'failed', round: number) =>
  at('gate', { command, exit_code: status === 'ok' ? 0 : 1, timed_out: false, log_path: `evidence/gates/${command}-${round}.log` }, status);
const stopAt = (status: RunStatus, next: string) => at('run_stop', { next }, status);

function actionOf(status: RunStatus, events: ReturnType<typeof at>[] = [], over: Partial<Input> = {}) {
  return nextActionOf({
    ticket: 'FE-123', flow: 'A', status, stale: false, steps: [], approved: false, replaced: false, outcomes: 0, worktree: null, abandon: () => false,
    ...over,
    events: events.map((event, index) => ({ id: index + 1, ...event })),
  });
}

test('a stop after a failed gate names the gate of the last round and its log', () => {
  const action = actionOf('needs_human', [
    move('building', 'gating'), gate('lint', 'failed', 1), gate('test', 'failed', 1), at('loop', { kind: 'fix' }), gate('lint', 'ok', 2), gate('test', 'failed', 2),
    move('gating', 'needs_human'), stopAt('needs_human', 'factory resume FE-123'),
  ]);
  expect(action).toEqual({
    kind: 'stopped', phase: 'gating', reason: null, gate: { command: 'test', log_path: 'evidence/gates/test-2.log' },
    note: null, commands: ['factory resume FE-123'], exit_code: 1,
  });
});

test('a stop in a later phase does not name a gate', () => {
  expect(actionOf('needs_human', [move('building', 'gating'), gate('test', 'ok', 1), move('gating', 'reviewing'), move('reviewing', 'needs_human')])?.gate).toBeNull();
});

test('a stop with no saved command falls back to resume, or to abandon before the build', () => {
  expect(actionOf('interrupted')?.commands).toEqual(['factory resume FE-123']);
  expect(actionOf('interrupted', [], { abandon: () => true })?.commands).toEqual(['factory abandon FE-123']);
  expect(actionOf('needs_human', [stopAt('needs_human', 'The plan step failed (timeout).')], { abandon: () => true })?.commands).toEqual(['factory abandon FE-123']);
});

test('a run without its worktree is not told to resume', () => {
  const events = [stopAt('needs_human', 'factory resume FE-123')];
  expect(actionOf('needs_human', events, { worktree: { exists: true } })?.commands).toEqual(['factory resume FE-123']);
  expect(actionOf('needs_human', events, { worktree: { exists: false } })?.commands).toEqual(['factory abandon FE-123']);
});

test('a final stop starts a new run, unless a newer run replaced it', () => {
  expect(actionOf('breach')?.commands).toEqual(['factory run FE-123']);
  expect(actionOf('breach', [], { replaced: true })?.commands).toEqual([]);
});

test('a waiting run names the command of its status', () => {
  expect(actionOf('awaiting_approval')).toMatchObject({ kind: 'approval', commands: ['factory approve FE-123'] });
  expect(actionOf('awaiting_approval', [], { approved: true })).toMatchObject({ kind: 'approved', commands: ['factory run FE-123'] });
  expect(actionOf('awaiting_mockup_approval')?.commands).toEqual(['factory resume FE-123 --approve', 'factory resume FE-123 --changes --note "..."']);
});

test('a working run has no action, and one whose process is gone names status', () => {
  expect(actionOf('building')).toBeNull();
  expect(actionOf('building', [], { stale: true })).toMatchObject({ kind: 'gone', commands: ['factory status FE-123'] });
});

test('a passed run asks for the outcome until one is recorded', () => {
  expect(actionOf('passed')).toMatchObject({ kind: 'passed', commands: ['factory outcome FE-123 accepted'] });
  expect(actionOf('passed', [], { outcomes: 1 })).toBeNull();
  expect(actionOf('passed', [], { replaced: true })).toBeNull();
  expect(actionOf('passed', [], { flow: 'F' })).toBeNull();
});

test.each([
  ['factory resume FE-123 --minutes +15 --cap \'+$2\'', 'factory resume FE-123 --minutes +15 --cap \'+$2\''],
  ['Raise the cap explicitly, for example: factory resume FE-123 --cap \'+$2\'.', 'factory resume FE-123 --cap \'+$2\''],
  ['Stopped in part 2 of 3 (Edit). factory resume FE-123', 'factory resume FE-123'],
  ['Look, then run factory resume FE-123 --cap \'+$2\'. To open the draft PR, run factory resume FE-123 --skip-explorer.', 'factory resume FE-123 --cap \'+$2\''],
  ['Run `factory resume FE-123 --from review --skip-explorer`.', 'factory resume FE-123 --from review --skip-explorer'],
  ['Check the version of figcraft-cli, then run factory resume FE-123 --changes again.', 'factory resume FE-123 --changes'],
  ['Run factory review https://github.com/acme/app/pull/7 again.', 'factory review https://github.com/acme/app/pull/7'],
  [abandonThenPlan('FE-123').next, abandonThenPlan('FE-123').nextCommand],
  ['Check that git can fetch, then run factory review again.', undefined],
])('the command in %j', (sentence, command) => {
  expect(commandIn(sentence)).toBe(command);
});
