import { expect, test } from 'vitest';

import type { RunStatus } from '../../src/event-log/schema.js';
import { flowStateOf } from '../../src/inspect/flow-state.js';
import type { JsonValue } from '../../src/platform/json.js';

type Log = Parameters<typeof flowStateOf>[0]['events'];

const at = (type: string, payload: Record<string, JsonValue>, status: string | null = null, step: string | null = null) => ({ type, payload_json: JSON.stringify(payload), status, step });
const move = (to: RunStatus) => at('run_status', { from: 'preflight', to }, to);
const inOrder = (...events: ReturnType<typeof at>[]): Log => events.map((event, index) => ({ id: index + 1, ...event }));
const done = (step: string, status = 'done') => ({ step, attempt: 1, status, exit_reason: null });

function flowOf(flow: string, status: RunStatus, steps: ReturnType<typeof done>[], events: Log) {
  const state = flowStateOf({ flow, status, steps, events, approved: false, fixLoops: 2 });
  return { ...state, steps: state?.steps.map((step) => `${step.id} ${step.state}`) };
}

const REVIEWED = [
  move('reviewing'),
  at('review', { verdict: 'changes_requested', outcome: 'changes_requested', problems: [] }, 'failed'),
  at('loop', { kind: 'review' }),
];

test('a review that asks for changes is failed while its fix runs', () => {
  const state = flowOf('A', 'reviewing', [done('plan'), done('build'), done('review-1'), done('review-fix-1', 'running')], inOrder(...REVIEWED));

  expect(state.current).toBe('review-fix');
  expect(state.steps).toEqual([
    'route done',
    'plan done',
    'approval done',
    'setup done',
    'write-tests skipped',
    'build done',
    'gates done',
    'fix skipped',
    'verifiers done',
    'verify-fix skipped',
    'review done',
    'verdict failed',
    'review-fix running',
    'explore pending',
    'draft-pr pending',
    'passed pending',
    'merge pending',
  ]);
});

test('after its fix the review is the current step again', () => {
  const events = inOrder(...REVIEWED, { ...at('usage', {}, null, 'review-fix-1'), payload_json: '' });
  const state = flowOf('A', 'reviewing', [done('review-1'), done('review-fix-1')], events);

  expect(state.current).toBe('review');
  expect(state.steps?.slice(10, 14)).toEqual(['review running', 'verdict pending', 'review-fix done', 'explore pending']);
});

test('a skipped explorer is skipped in a passed run, and the merge is left to the owner', () => {
  const events = inOrder(move('reviewing'), at('explorer', { verdicts: [], skipped: 'No ui section.' }), move('opening_pr'), at('draft_pr', { number: 1 }));
  const state = flowOf('A', 'passed', [done('review-1')], events);

  expect(state.current).toBeNull();
  expect(state.steps?.slice(-4)).toEqual(['explore skipped', 'draft-pr done', 'passed done', 'merge pending']);
});

test('the merge is done once every pull request of the run is saved as merged', () => {
  const part = (number: number) => at('draft_pr', { number, part: number });
  const merged = (number: number) => at('pr_merged', { number, merged_at: '2027-01-01T10:00:00.000Z' });
  const events = [move('opening_pr'), at('part_started', { part: 2, total: 2, title: 'Piece 2', base_commit: 'abc' }), part(1), part(2), merged(1)];

  expect(flowOf('A', 'passed', [], inOrder(...events)).steps?.at(-1)).toBe('merge pending');
  expect(flowOf('A', 'passed', [], inOrder(...events, merged(2))).steps?.at(-1)).toBe('merge done');
});

test('a change request on a mockup opens the approval again', () => {
  const asked = inOrder(move('awaiting_mockup_approval'), move('changes_requested'));
  const asking = flowOf('C', 'changes_requested', [done('grill'), done('mockup-v1'), done('grill-v2', 'running')], asked);
  expect(asking.steps).toEqual([
    'route done',
    'context done',
    'grill done',
    'mockup done',
    'approval pending',
    'changes running',
    'approved pending',
  ]);

  const again = flowOf('C', 'awaiting_mockup_approval', [done('grill-v2'), done('mockup-v2')], inOrder(move('changes_requested'), move('awaiting_mockup_approval')));
  expect(again.steps?.slice(4)).toEqual(['approval waiting', 'changes done', 'approved pending']);
});

test('a flow with no definition has no flow state', () => {
  expect(flowStateOf({ flow: 'D', status: 'refused', steps: [], events: [], approved: false, fixLoops: null })).toBeNull();
});
