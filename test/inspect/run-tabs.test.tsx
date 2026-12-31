// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { click } from '../support/click';
import { runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const GATES = {
  schema_version: 1,
  gates: [{
    round: 1,
    started_at: null,
    ended_at: null,
    id: 1,
    command: 'npm test',
    exit_code: 0,
    timed_out: false,
    log_path: 'evidence/gates/test-1.log',
    checks: [{ item: 'gates.test', ok: true, note: 'exit 0' }],
  }],
  verifiers: [],
  frozen_paths: [],
  ac_map: [],
  gaps: [],
};

afterEach(() => {
  cleanup();
});

function install(): { runFetches: () => number } {
  let runFetches = 0;
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: DEFAULT_SERVER })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId/gates', () => HttpResponse.json(GATES)),
    http.get('/api/runs/:runId', () => {
      runFetches += 1;
      return HttpResponse.json(runDetailBody());
    }),
  );
  return { runFetches: () => runFetches };
}

test('clicking Gates & verifiers opens /runs/run-1/gates and the gate panel', async () => {
  install();
  const router = openAt('/runs/run-1');
  await screen.findByTestId('run-detail.header.title');
  click('run-detail.tabs.gates');
  expect(router.state.location.pathname).toBe('/runs/run-1/gates');
  expect(await see('gate-evidence.gate.1.command')).toBe('npm test');
  expect(text('gate-evidence.gate.1.state')).toBe('pass');
  expect(text('run-detail.header.title')).toBe('FE-123');
  expect(screen.queryByTestId('run-detail.steps.heading')).toBeNull();
  expect(screen.getByTestId('run-detail.tabs.gates').getAttribute('aria-current')).toBe('page');
  expect(screen.getByTestId('run-detail.tabs.timeline').getAttribute('aria-current')).toBeNull();
});

test('opening /runs/run-1/gates shows the gate panel and marks Gates active', async () => {
  install();
  const router = openAt('/runs/run-1/gates');
  expect(await see('gate-evidence.gate.1.command')).toBe('npm test');
  expect(text('gate-evidence.gate.1.state')).toBe('pass');
  expect(text('run-detail.header.title')).toBe('FE-123');
  expect(router.state.location.pathname).toBe('/runs/run-1/gates');
  expect(screen.queryByTestId('run-detail.steps.heading')).toBeNull();
  expect(screen.getByTestId('run-detail.tabs.gates').getAttribute('aria-current')).toBe('page');
  expect(screen.getByTestId('run-detail.tabs.timeline').getAttribute('aria-current')).toBeNull();
  expect(screen.getByTestId('run-detail.tabs.event-log').tagName).toBe('A');
  expect(screen.queryByRole('link', { name: 'Steps' })).toBeNull();
});

test('clicking Timeline from the gates URL opens /runs/run-1 and the timeline', async () => {
  install();
  const router = openAt('/runs/run-1/gates');
  await screen.findByTestId('gate-evidence.gate.1.command');
  click('run-detail.tabs.timeline');
  expect(router.state.location.pathname).toBe('/runs/run-1');
  expect(await see('run-detail.timeline.legend.agent-step')).toBe('agent step');
  expect(text('run-detail.steps.heading')).toBe('Steps');
  expect(screen.queryByTestId('run-detail.log.count')).toBeNull();
  expect(screen.queryByTestId('gate-evidence.gate.1.command')).toBeNull();
  expect(screen.getByTestId('run-detail.tabs.timeline').getAttribute('aria-current')).toBe('page');
  expect(screen.getByTestId('run-detail.tabs.gates').getAttribute('aria-current')).toBeNull();
});

test('back from Gates returns to the timeline', async () => {
  install();
  const router = openAt('/runs/run-1');
  await screen.findByTestId('run-detail.steps.heading');
  click('run-detail.tabs.gates');
  expect(await see('gate-evidence.gate.1.command')).toBe('npm test');
  expect(router.state.location.pathname).toBe('/runs/run-1/gates');
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/runs/run-1');
  expect(await see('run-detail.timeline.legend.agent-step')).toBe('agent step');
  expect(text('run-detail.steps.heading')).toBe('Steps');
  expect(screen.queryByTestId('run-detail.log.count')).toBeNull();
  expect(screen.queryByTestId('gate-evidence.gate.1.command')).toBeNull();
});

test('an unknown tab segment replaces the location with the timeline', async () => {
  install();
  const router = openAt('/runs/run-1/nope');
  expect(await see('run-detail.timeline.legend.agent-step')).toBe('agent step');
  expect(text('run-detail.steps.heading')).toBe('Steps');
  expect(screen.queryByTestId('run-detail.log.count')).toBeNull();
  expect(router.state.location.pathname).toBe('/runs/run-1');
  expect(router.state.historyAction).toBe('REPLACE');
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/runs/run-1');
});

test('clicking Event log opens /runs/run-1/events and the event log', async () => {
  install();
  const router = openAt('/runs/run-1');
  await screen.findByTestId('run-detail.header.title');
  click('run-detail.tabs.event-log');
  expect(router.state.location.pathname).toBe('/runs/run-1/events');
  expect(await see('run-detail.log.count')).toBe('0 events \u00b7 newest first');
  expect(screen.getByRole('heading', { name: 'Event log' }).textContent).toBe('Event log');
  expect(screen.queryByTestId('run-detail.steps.heading')).toBeNull();
  expect(screen.getByTestId('run-detail.tabs.event-log').getAttribute('aria-current')).toBe('page');
  expect(screen.getByTestId('run-detail.tabs.timeline').getAttribute('aria-current')).toBeNull();
});

test('opening /runs/run-1/events shows the empty event log', async () => {
  install();
  const router = openAt('/runs/run-1/events');
  expect(await see('run-detail.log.count')).toBe('0 events \u00b7 newest first');
  expect(screen.getByRole('heading', { name: 'Event log' }).textContent).toBe('Event log');
  expect(router.state.location.pathname).toBe('/runs/run-1/events');
  expect(screen.queryByTestId('run-detail.steps.heading')).toBeNull();
});

test('the timeline shows the steps table and not the event log', async () => {
  install();
  openAt('/runs/run-1');
  expect(await see('run-detail.steps.heading')).toBe('Steps');
  expect(screen.queryByTestId('run-detail.log.count')).toBeNull();
  expect(text('run-detail.header.steps')).toBe('0 steps');
});

test('the tab bar is Timeline, Gates & verifiers, Event log and Flow', async () => {
  install();
  openAt('/runs/run-1');
  await screen.findByTestId('run-detail.tabs.timeline');
  const ids = ['run-detail.tabs.timeline', 'run-detail.tabs.gates', 'run-detail.tabs.event-log', 'run-detail.tabs.flow'];
  expect(ids.map((id) => screen.getByTestId(id).tagName)).toEqual(['A', 'A', 'A', 'A']);
  expect(ids.map((id) => text(id))).toEqual(['Timeline', 'Gates & verifiers', 'Event log', 'Flow']);
  const bar = screen.getByTestId('run-detail.tabs.timeline').parentElement;
  expect(bar?.querySelectorAll('a').length).toBe(4);
  expect(bar?.childElementCount).toBe(5);
  expect(bar?.textContent).toBe('TimelineGates & verifiersEvent logFlow');
  expect(screen.queryByRole('link', { name: 'Steps' })).toBeNull();
});

test('back from Gates returns to the event log', async () => {
  install();
  const router = openAt('/runs/run-1/events');
  expect(await see('run-detail.log.count')).toBe('0 events \u00b7 newest first');
  click('run-detail.tabs.gates');
  expect(await see('gate-evidence.gate.1.command')).toBe('npm test');
  expect(router.state.location.pathname).toBe('/runs/run-1/gates');
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/runs/run-1/events');
  expect(await see('run-detail.log.count')).toBe('0 events \u00b7 newest first');
  expect(screen.queryByTestId('gate-evidence.gate.1.command')).toBeNull();
});

test('switching tabs fetches the run once', async () => {
  const poll = install();
  openAt('/runs/run-1');
  await screen.findByTestId('run-detail.steps.heading');
  expect(poll.runFetches()).toBe(1);
  click('run-detail.tabs.event-log');
  await screen.findByTestId('run-detail.log.count');
  click('run-detail.tabs.gates');
  await screen.findByTestId('gate-evidence.gate.1.command');
  click('run-detail.tabs.timeline');
  await screen.findByTestId('run-detail.steps.heading');
  expect(poll.runFetches()).toBe(1);
});
