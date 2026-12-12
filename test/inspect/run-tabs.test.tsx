// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test } from 'vitest';

import { server } from '../support/msw';
import { click } from '../support/click';
import { text } from '../support/text';
import { routes } from '../../ui/routes';

const DASH = '\u2013';
const STARTED = '2026-12-01T00:00:00.000Z';

const TOTALS = {
  cost: DASH,
  detail: null,
  reported_usd: 0,
  estimated_usd: 0,
  input_tokens: null,
  output_tokens: null,
  cache_read_tokens: null,
  cache_write_tokens: null,
  reasoning_tokens: null,
  context_used: null,
  context_window: null,
};

const SERVER = {
  host: '127.0.0.1',
  port: 4317,
  factory_version: '0.1.0',
  db_schema_version: 1,
  poll_interval_ms: 1000,
};

const RUN = {
  schema_version: 1,
  run: {
    run_id: 'run-1',
    ticket: 'FE-123',
    repo: 'example-frontend',
    flow: 'A',
    status: 'passed',
    tier: 'T1',
    base_commit: 'abc1234',
    config_hash: '0123456789abcdef',
    summary: null,
    started_at: STARTED,
    ended_at: STARTED,
    duration: '1m 0s',
    approval_wait: null,
    approval_from: null,
    approved_line: null,
    approval_ended_at: null,
    pr: null,
    fix_loops: { count: 0, cap: 2 },
    totals: TOTALS,
    steps: [],
    marks: [],
    approvals: [],
    gaps: [],
    processes: [],
  },
};

const GATES = {
  schema_version: 1,
  gates: [{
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
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: SERVER })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId/gates', () => HttpResponse.json(GATES)),
    http.get('/api/runs/:runId', () => {
      runFetches += 1;
      return HttpResponse.json(RUN);
    }),
  );
  return { runFetches: () => runFetches };
}

function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

async function see(id: string): Promise<string> {
  await screen.findByTestId(id);
  return text(id);
}

test('clicking Gates & verifiers opens /runs/run-1/gates and the gate panel', async () => {
  install();
  const router = open('/runs/run-1');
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
  const router = open('/runs/run-1/gates');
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
  const router = open('/runs/run-1/gates');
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
  const router = open('/runs/run-1');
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
  const router = open('/runs/run-1/nope');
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
  const router = open('/runs/run-1');
  await screen.findByTestId('run-detail.header.title');
  click('run-detail.tabs.event-log');
  expect(router.state.location.pathname).toBe('/runs/run-1/events');
  expect(screen.getByRole('heading', { name: 'Event log' }).textContent).toBe('Event log');
  expect(await see('run-detail.log.count')).toBe('0 events \u00b7 newest first');
  expect(screen.queryByTestId('run-detail.steps.heading')).toBeNull();
  expect(screen.getByTestId('run-detail.tabs.event-log').getAttribute('aria-current')).toBe('page');
  expect(screen.getByTestId('run-detail.tabs.timeline').getAttribute('aria-current')).toBeNull();
});

test('opening /runs/run-1/events shows the empty event log', async () => {
  install();
  const router = open('/runs/run-1/events');
  expect(await see('run-detail.log.count')).toBe('0 events \u00b7 newest first');
  expect(screen.getByRole('heading', { name: 'Event log' }).textContent).toBe('Event log');
  expect(router.state.location.pathname).toBe('/runs/run-1/events');
  expect(screen.queryByTestId('run-detail.steps.heading')).toBeNull();
});

test('the timeline shows the steps table and not the event log', async () => {
  install();
  open('/runs/run-1');
  expect(await see('run-detail.steps.heading')).toBe('Steps');
  expect(screen.queryByTestId('run-detail.log.count')).toBeNull();
  expect(text('run-detail.header.steps')).toBe('0 steps');
});

test('the tab bar is Timeline, Gates & verifiers and Event log', async () => {
  install();
  open('/runs/run-1');
  await screen.findByTestId('run-detail.tabs.timeline');
  const ids = ['run-detail.tabs.timeline', 'run-detail.tabs.gates', 'run-detail.tabs.event-log'];
  expect(ids.map((id) => screen.getByTestId(id).tagName)).toEqual(['A', 'A', 'A']);
  expect(ids.map((id) => text(id))).toEqual(['Timeline', 'Gates & verifiers', 'Event log']);
  const bar = screen.getByTestId('run-detail.tabs.timeline').parentElement;
  expect(bar?.childElementCount).toBe(3);
  expect(bar?.textContent).toBe('TimelineGates & verifiersEvent log');
  expect(screen.queryByRole('link', { name: 'Steps' })).toBeNull();
});

test('back from Gates returns to the event log', async () => {
  install();
  const router = open('/runs/run-1/events');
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
  open('/runs/run-1');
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
