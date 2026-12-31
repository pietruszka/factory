// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { click } from '../support/click';
import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const row = (step: string, status: string, over: Record<string, unknown> = {}) => ({
  step, attempt: 1, role: 'builder', model: 'composer-2.5', purpose: null, exit_reason: null, status,
  started_at: '2026-12-01T00:00:00.000Z', ended_at: status === 'running' ? null : '2026-12-01T00:01:00.000Z', usage: EMPTY_TOTALS, ...over,
});

const at = (id: string, state: string, over: Record<string, unknown> = {}) => ({ id, state, step: null, attempt: null, used: null, cap: null, ...over });

const accepted = (flow: string, rule: string) => ({
  flow, tier: 'T1', size: 'S', clarity: 'clear', ui_involvement: 'none', rule, decision: 'accept', reason: `Flow ${flow} at T1.`, next: 'factory approve FE-123', paths: [],
});

const LIVE = {
  flow: 'A',
  status: 'reviewing',
  steps: [row('plan', 'done'), row('build', 'done'), row('fix-1', 'done'), row('review-1', 'running', { model: 'claude-opus-5-5-high' })],
  flow_state: {
    phase: 'reviewing',
    current: 'review',
    steps: [
      at('route', 'done'), at('plan', 'done', { step: 'plan', attempt: 1 }), at('approval', 'done'), at('setup', 'done'), at('write-tests', 'skipped'),
      at('build', 'done', { step: 'build', attempt: 1 }), at('gates', 'done'), at('fix', 'done', { step: 'fix-1', attempt: 1, used: 1, cap: 2 }),
      at('verifiers', 'done'), at('verify-fix', 'skipped', { used: 0, cap: 2 }), at('review', 'running', { step: 'review-1', attempt: 1 }),
      at('verdict', 'pending'), at('review-fix', 'pending', { used: 0, cap: 2 }), at('explore', 'pending'), at('draft-pr', 'pending'), at('passed', 'pending'), at('merge', 'pending'),
    ],
    stop: null,
    route: accepted('A', 'label:flow-a+tier:T1'),
  },
};

const STOPPED = {
  flow: 'E',
  status: 'cannot_reproduce',
  flow_state: {
    phase: 'reproducing',
    current: 'red-run',
    steps: [
      at('route', 'done'), at('plan', 'done'), at('approval', 'done'), at('setup', 'done'), at('write-repro', 'done'),
      at('red-run', 'stopped', { used: 3, cap: 3 }), at('build', 'pending'),
    ],
    stop: { status: 'cannot_reproduce', reason: 'the test did not fail', next: 'factory abandon FE-123', exit_code: 1 },
    route: accepted('E', 'label:bug+tier:T1'),
  },
};

const REFUSED = {
  flow: 'B',
  status: 'refused',
  flow_state: {
    phase: 'routing',
    current: 'route',
    steps: [at('route', 'stopped')],
    stop: { status: 'refused', reason: 'flow B', next: 'Do this next', exit_code: 2 },
    route: {
      flow: 'B', tier: 'T1', size: 'S', clarity: 'clear', ui_involvement: 'none', rule: 'label:flow-b+tier:T1',
      decision: 'refused', reason: 'Flow B is refused.', next: 'Do this next', paths: ['src/todos.ts'],
    },
  },
};

afterEach(() => {
  cleanup();
});

function open(path: string, run: Record<string, unknown>) {
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: DEFAULT_SERVER })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId/steps/*', () => HttpResponse.json({ schema_version: 1, step: null })),
    http.get('/api/runs/:runId', () => HttpResponse.json(runDetailBody(run))),
  );
  return openAt(path);
}

test('a live run shows the active phase, the fix loop it used, and the running step', async () => {
  open('/runs/run-1/flow', LIVE);
  expect(await see('run-detail.flow-map.run-1.summary')).toBe('9 phases · phase 8 of 9 active');
  expect(text('run-detail.flow-step.fix')).toContain('fix-1');
  expect(text('run-detail.flow-step.review.foot')).toBe('running');
  expect(text('run-detail.flow-step.verify-fix.foot')).toBe('not needed');
  expect(text('run-detail.flow-loop.fix')).toBe('fix 1/2');
  expect(text('run-detail.flow-map.run-1.footer')).toBe('Live run · current phase: reviewing (step review-1) · caps.A.fix_loops = 2 (1 used in gating, 0 used in verifying, 0 used in reviewing)');
  expect(screen.queryByTestId('run-detail.flow-stop.run-1')).toBeNull();
});

const partOf = (part: number, state: string, over: Record<string, unknown> = {}) => ({
  part, total: 3, title: `Piece ${part}`, state, fix_loops: { count: 0, cap: 2 }, duration: '1m 0s', usage: { ...EMPTY_TOTALS, cost: '$1.50 reported' }, pr: null, flow_state: null, ...over,
});
const FIRST = {
  ...LIVE.flow_state,
  current: null,
  steps: LIVE.flow_state.steps.map((step) => (step.id === 'review' ? at('review', 'done', { step: 'p1-review-1', attempt: 1 }) : step.id === 'fix' ? at('fix', 'skipped', { used: 0, cap: 2 }) : step)),
};
const IN_PARTS = {
  ...LIVE,
  steps: [row('plan', 'done'), row('p1-review-1', 'done'), row('p2-review-1', 'running')],
  parts: [partOf(1, 'done', { flow_state: FIRST }), partOf(2, 'running'), partOf(3, 'pending', { duration: null })],
};

test('a run with several parts opens on the part it is in, and a click shows an earlier part', async () => {
  const router = open('/runs/run-1/flow', IN_PARTS);
  expect(await see('run-detail.flow-map.run-1.shown')).toContain('shown: part 2, Piece 2');
  expect(text('run-detail.flow-map.run-1.summary')).toBe('9 phases · phase 8 of 9 active');
  expect(text('run-detail.flow-part.2.facts')).toBe('running · 1m 0s · $1.50');
  expect(text('run-detail.flow-part.3.facts')).toBe('not started');
  expect(screen.getByTestId<HTMLButtonElement>('run-detail.flow-part.3').disabled).toBe(true);
  expect(text('run-detail.flow-step.explore')).toContain('Runs once, after the last part.');

  click('run-detail.flow-part.1');
  expect(router.state.location.search).toBe('?part=1');
  expect(screen.getByTestId('run-detail.flow-part.1').getAttribute('aria-pressed')).toBe('true');
  expect(text('run-detail.flow-map.run-1.summary')).toBe('9 phases · part 1 finished');
  expect(text('run-detail.flow-map.run-1.footer')).toBe('Part 1 finished · status: reviewing · caps.A.fix_loops = 2 per part (part 1: 0 used in gating, 0 used in verifying, 0 used in reviewing)');
  expect(screen.getByTestId('run-detail.flow-step.review').getAttribute('href')).toBe('/runs/run-1/steps/p1-review-1/1');

  // The part the run is in has no address of its own, so the page follows the run again.
  click('run-detail.flow-part.2');
  expect(router.state.location.search).toBe('');
});

test('a part that did not start cannot be opened by its address, and a one-part run has no parts', async () => {
  open('/runs/run-1/flow?part=3', IN_PARTS);
  expect(await see('run-detail.flow-map.run-1.shown')).toContain('shown: part 2, Piece 2');
  cleanup();
  open('/runs/run-1/flow?part=1', LIVE);
  expect(await see('run-detail.flow-map.run-1.summary')).toBe('9 phases · phase 8 of 9 active');
  expect(screen.queryByTestId('run-detail.flow-part.1')).toBeNull();
});

test('an earlier part of a stopped run keeps the stop box and is not stopped itself', async () => {
  const stop = { status: 'needs_human', reason: null, next: 'factory resume FE-123', exit_code: 1 };
  open('/runs/run-1/flow?part=1', { ...IN_PARTS, status: 'needs_human', parts: [partOf(1, 'done', { flow_state: FIRST }), partOf(2, 'failed')], flow_state: { ...LIVE.flow_state, stop } });
  expect(await see('run-detail.flow-stop.run-1.title')).toBe('Stopped in reviewing · needs_human (exit 1)');
  expect(text('run-detail.flow-map.run-1.summary')).toBe('9 phases · part 1 finished');
  expect(text('run-detail.flow-part.2.facts')).toBe('failed · 1m 0s · $1.50');
});

test('a finished step opens its step page, and a running or code step is not a link', async () => {
  const router = open('/runs/run-1/flow', LIVE);
  await screen.findByTestId('run-detail.flow-map.run-1');
  expect(['fix', 'review', 'gates', 'verdict'].map((id) => screen.getByTestId(`run-detail.flow-step.${id}`).tagName)).toEqual(['A', 'DIV', 'DIV', 'DIV']);
  click('run-detail.flow-step.fix');
  expect(router.state.location.pathname).toBe('/runs/run-1/steps/fix-1/1');
});

test('a stopped run shows where, why and the next command, and the steps it did not reach', async () => {
  open('/runs/run-1/flow', STOPPED);
  expect(await see('run-detail.flow-stop.run-1.title')).toBe('Stopped in reproducing · cannot_reproduce (exit 1)');
  expect(text('run-detail.flow-stop.run-1.reason')).toBe('the test did not fail');
  expect(text('run-detail.flow-stop.run-1.next')).toBe('Next: factory abandon FE-123');
  expect(text('run-detail.flow-map.run-1.summary')).toBe('10 phases · stopped at phase 5 (reproducing)');
  expect(text('run-detail.flow-loop.write-repro')).toBe('retry 3/3');
  expect(text('run-detail.flow-loop.cannot-reproduce')).toBe('> limit');
  expect(text('run-detail.flow-step.build.foot')).toBe('not reached');
});

test('the flow badge opens the phase strip, and Escape closes it and returns the focus', async () => {
  open('/runs/run-1', LIVE);
  fireEvent.click(await screen.findByTestId('run-detail.header.flow-badge'));
  expect(text('run-detail.flow-popover.run-1.summary')).toBe('phase 8 / 9 · fix 1/2 used in gating');
  expect(text('run-detail.flow-popover.run-1.awaiting_approval')).toBe('✓ approved');
  expect(screen.getByTestId('run-detail.flow-popover.run-1.reviewing').getAttribute('aria-current')).toBe('step');
  expect(text('run-detail.flow-popover.run-1.opening_pr')).toBe('○ opening_pr');
  expect(text('run-detail.flow-popover.run-1.current')).toBe('Read-only helper · current step: review-1 (claude-opus-5-5-high)');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByTestId('run-detail.flow-popover.run-1')).toBeNull();
  expect(document.activeElement).toBe(screen.getByTestId('run-detail.header.flow-badge'));
});

test('View full flow opens the Flow tab and closes the popover', async () => {
  const router = open('/runs/run-1', LIVE);
  fireEvent.click(await screen.findByTestId('run-detail.header.flow-badge'));
  click('run-detail.flow-popover.run-1.open');
  expect(router.state.location.pathname).toBe('/runs/run-1/flow');
  expect(await see('run-detail.flow-map.run-1.summary')).toBe('9 phases · phase 8 of 9 active');
  expect(screen.queryByTestId('run-detail.flow-popover.run-1')).toBeNull();
});

test('a refused run opens on Timeline, and its Flow tab says why it stopped', async () => {
  const router = open('/runs/run-1', REFUSED);
  expect(await see('run-detail.steps.heading')).toBe('Steps');
  expect(router.state.location.pathname).toBe('/runs/run-1');
  expect(screen.getByTestId('run-detail.tabs.timeline').getAttribute('aria-current')).toBe('page');
  click('run-detail.tabs.flow');
  expect(await see('run-detail.flow-stop.run-1.title')).toBe('Refused at router step 7 · route_refused (exit 2)');
  expect(text('run-detail.flow-stop.run-1.next')).toBe('Next: Do this next');
});

test('the router ladder of a refused flow B run marks the step that decided', async () => {
  open('/runs/run-1/flow', REFUSED);
  expect(await see('run-detail.router-step.7')).toContain('REFUSED');
  const states = Array.from({ length: 10 }, (_, index) => screen.getByTestId(`run-detail.router-step.${index + 1}`).dataset.state);
  expect(states).toEqual(['done', 'done', 'done', 'done', 'done', 'done', 'stopped', 'pending', 'pending', 'pending']);
  expect(text('run-detail.router-step.8')).toContain('Not reached: decided at step 7.');
  expect(text('run-detail.route-event.rule')).toBe('label:flow-b+tier:T1');
  expect(text('run-detail.route-event.paths')).toBe('src/todos.ts');
  expect(text('run-detail.route-stop.run-1.command')).toContain('factory plan FE-123');
});

test('a flow B run at tier T2 was refused by the tier check', async () => {
  open('/runs/run-1/flow', { ...REFUSED, flow_state: { ...REFUSED.flow_state, route: { ...REFUSED.flow_state.route, tier: 'T2', rule: 'label:flow-b+tier:T2' } } });
  expect(await see('run-detail.flow-stop.run-1.title')).toBe('Refused at router step 6 · route_refused (exit 2)');
  expect(screen.getByTestId('run-detail.router-step.6').dataset.state).toBe('stopped');
  expect(screen.getByTestId('run-detail.router-step.7').dataset.state).toBe('pending');
});

test('a run of a flow with no definition has a plain badge and says there is no map', async () => {
  open('/runs/run-1/flow', { flow: 'G', status: 'refused' });
  expect(await see('run-detail.flow.empty')).toContain('No flow map');
  expect(text('run-detail.header.flow')).toBe('G');
  expect(screen.queryByTestId('run-detail.header.flow-badge')).toBeNull();
});
