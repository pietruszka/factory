// @vitest-environment jsdom
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { HttpResponse } from 'msw';
import { createHashRouter, createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, openEventLogReadOnly, type EventLog } from '../../src/event-log/open';
import { RUN_STATUSES } from '../../src/event-log/schema';
import { readListView, type ListView } from '../../src/inspect/list-view';
import { createFakeProcessTable } from '../../src/ports/process-table';
import { runFolderPath } from '../../src/run-folder/path';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { createFakeDeps } from '../support/fake-deps';
import { mockRunList, server as mockServer } from '../support/msw';
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { routes } from '../../ui/routes';
import { darkTheme, lightTheme } from '../../ui/theme.css';

const NOW = '2026-03-10T00:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const DASH = '\u2013';

const VARIANTS: Record<(typeof RUN_STATUSES)[number], string> = {
  preflight: 'live',
  routing: 'live',
  planning: 'live',
  building: 'live',
  gating: 'live',
  verifying: 'live',
  reviewing: 'live',
  opening_pr: 'live',
  awaiting_approval: 'human',
  passed: 'ok',
  needs_human: 'attention',
  breach: 'solid',
  budget: 'amber',
  timeout: 'amber',
  cost_missing: 'amber',
  cannot_reproduce: 'amber',
  config_drift: 'amber',
  refused: 'neutral',
  killed: 'neutral',
  interrupted: 'neutral',
};

const LANE_PENDING = {
  router: 'pending',
  planner: 'pending',
  builder: 'pending',
  gates: 'pending',
  verifiers: 'pending',
  reviewer: 'pending',
} as const;

const FIXTURE_SERVER = {
  host: '127.0.0.1',
  port: 4317,
  factory_version: '0.1.0',
  db_schema_version: 1 as number | null,
  poll_interval_ms: 1000,
};

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
  vi.unstubAllGlobals();
  window.location.hash = '';
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function openLog(sb: EventLogSandbox): EventLog {
  return track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: NOW_MS }) }));
}

function writeTicket(env: NodeJS.ProcessEnv): void {
  const folder = runFolderPath(env, 'example-frontend', 'FE-101');
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'ticket.json'),
    JSON.stringify({
      ticket: {
        key: 'FE-101',
        summary: 'Add list view',
        description: 'Runs listed on one page.',
        acceptanceCriteria: 'The list shows one card per run.',
        status: 'To Do',
      },
      hash: { digest: '0'.repeat(64) },
    }),
  );
}

function seedThree(log: EventLog): void {
  log.insertRun(runInput({
    run_id: 'run-103',
    ticket: 'FE-103',
    repo: 'example-frontend',
    flow: 'E',
    status: 'passed',
    started_at: '2026-03-08T00:00:00.000Z',
    ended_at: '2026-03-08T01:00:00.000Z',
  }));
  log.appendEvent({
    run_id: 'run-103',
    type: 'usage',
    started_at: '2026-03-08T00:00:00.000Z',
    cost_usd: 1,
    usage_source: 'reported',
    input_tokens: 1000,
    output_tokens: 50,
  });
  log.insertRun(runInput({
    run_id: 'run-101',
    ticket: 'FE-101',
    repo: 'example-frontend',
    flow: 'A',
    status: 'building',
    started_at: '2026-03-07T00:00:00.000Z',
  }));
  log.appendEvent({
    run_id: 'run-101',
    type: 'usage',
    started_at: '2026-03-07T00:00:00.000Z',
    cost_usd: 0.25,
    usage_source: 'estimated',
  });
  log.upsertStep({ run_id: 'run-101', step: 'implement', attempt: 1, status: 'running' });
  log.insertRun(runInput({
    run_id: 'run-102',
    ticket: 'FE-102',
    repo: 'example-frontend',
    flow: 'H',
    status: 'killed',
    started_at: '2026-03-02T00:00:00.000Z',
    ended_at: '2026-03-02T00:00:30.000Z',
  }));
  log.appendEvent({
    run_id: 'run-102',
    type: 'usage',
    started_at: '2026-03-02T00:00:00.000Z',
    cost_usd: 5,
    usage_source: 'reported',
  });
}

async function fixtureView(): Promise<ListView> {
  const sb = home();
  const log = openLog(sb);
  seedThree(log);
  writeTicket(sb.env);
  log.close();
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  return readListView({
    reader,
    env: sb.env,
    nowMs: NOW_MS,
    nowIso: NOW,
    processTable: createFakeProcessTable(),
  });
}

function stubList(body: unknown): void {
  vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }));
}

function withServer(body: unknown): unknown {
  if (typeof body === 'object' && body !== null && !('server' in body)) return { ...body, server: FIXTURE_SERVER };
  return body;
}

function renderAt(body: unknown, entry = '/runs') {
  stubList(withServer(body));
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  return router;
}

function runCard(over: Record<string, unknown> = {}) {
  return {
    run_id: 'run-1',
    repo: null,
    tier: null,
    ticket: 'FE-101',
    flow: 'A',
    status: 'passed',
    summary: null,
    cost: DASH,
    duration: '30s',
    tokens: DASH,
    step: null,
    attempt: null,
    next: null,
    last_event_at: '2026-03-08T00:00:00.000Z',
    started_at: null,
    stale: false,
    reason: null,
    cap_usd_effective: null,
    spent_usd: null,
    pr: null,
    fix_loops: { count: 0, cap: null },
    lanes: { ...LANE_PENDING },
    ...over,
  };
}

function listPayload(runs: unknown[], server: typeof FIXTURE_SERVER = FIXTURE_SERVER) {
  return { schema_version: 1, runs, active: { count: 0 }, week: { count: 0, cost: DASH }, server };
}

function usePollClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
  // React Query notifies on a real setTimeout(0). Run that inside act so the page paints.
  notifyManager.setScheduler((callback) => {
    act(() => {
      callback();
    });
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    // tickAsync runs an interval twice at the boundary. A sync tick fires it once; the 0ms async tick flushes the fetch.
    if (ms > 0) vi.advanceTimersByTime(ms);
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function shown(): Promise<HTMLElement[]> {
  await screen.findByRole('region', { name: 'Active' });
  return screen.queryAllByRole('article');
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

function httpGet(port: number, path: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown));
    });
    req.on('error', reject);
    req.end();
  });
}

test('lists FE-103, FE-101, FE-102 with the fixture card text', async () => {
  renderAt(await fixtureView());
  const articles = await shown();
  expect(articles.map((article) => article.getAttribute('aria-label'))).toEqual(['FE-103', 'FE-101', 'FE-102']);
  const [first, second, third] = articles;
  expect(first?.textContent).toContain('E');
  expect(first?.textContent).toContain('passed');
  expect(first?.textContent).toContain('$1.00');
  expect(first?.textContent).toContain('reported');
  expect(first?.textContent).toContain('1h 0m 0s');
  expect(first?.textContent).toContain('1.05k');
  expect(second?.textContent).toContain('A');
  expect(second?.textContent).toContain('building');
  expect(second?.textContent).toContain('$0.25');
  expect(second?.textContent).toContain('est.');
  expect(second?.textContent).toContain('72h 0m 0s');
  expect(second?.textContent).toContain(DASH);
  expect(second?.textContent).toContain('Add list view');
  expect(third?.textContent).toContain('H');
  expect(third?.textContent).toContain('killed');
  expect(third?.textContent).toContain('$5.00');
  expect(third?.textContent).toContain('reported');
  expect(third?.textContent).toContain('30s');
  expect(third?.textContent).toContain(DASH);
  for (const article of articles) {
    for (const label of ['router', 'planner', 'builder', 'gates', 'verify', 'review']) {
      expect(article.textContent).toContain(label);
    }
  }
});

function chip(group: string, name: string): HTMLElement {
  return within(screen.getByRole('group', { name: group })).getByRole('button', { name });
}

test('status filter stopped leaves FE-102', async () => {
  renderAt(await fixtureView());
  await shown();
  fireEvent.click(chip('Status', 'stopped'));
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['FE-102']);
});

test('flow filter A leaves FE-101', async () => {
  renderAt(await fixtureView());
  await shown();
  fireEvent.click(chip('Flow', 'A'));
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['FE-101']);
});

test('breach badge is solid and passed badge is ok', async () => {
  const runs = RUN_STATUSES.map((status) => runCard({
    run_id: `run-${status}`,
    ticket: `T-${status}`,
    status,
  }));
  renderAt({ schema_version: 1, runs, active: { count: 0 }, week: { count: 0, cost: DASH } });
  await shown();
  for (const status of RUN_STATUSES) {
    const badge = screen.getByRole('article', { name: `T-${status}` }).querySelector('[data-variant]');
    expect(badge?.getAttribute('data-variant')).toBe(VARIANTS[status]);
    expect(badge?.textContent).toBe(status);
  }
});

test('request summary comes from ticket.json', async () => {
  renderAt(await fixtureView());
  const articles = await shown();
  expect(articles[1]?.textContent).toContain('Add list view');
  expect(articles[2]?.textContent).toContain('FE-102');
  expect(articles[2]?.textContent).not.toContain('Add list view');
});

test('the list has no kill, approve, resume or stop control', async () => {
  renderAt(await fixtureView());
  await shown();
  for (const name of ['kill', 'approve', 'resume', 'stop']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('link', { name })).toBeNull();
    expect(screen.queryByRole('menuitem', { name })).toBeNull();
  }
});

test('nav link runs points at /runs', async () => {
  renderAt(await fixtureView());
  await shown();
  expect(screen.getByRole('link', { name: 'Runs' }).getAttribute('href')).toBe('/runs');
});

test('theme root class toggles from dark to light', async () => {
  renderAt(await fixtureView());
  await shown();
  expect(document.querySelector(`.${CSS.escape(darkTheme)}`)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
  expect(document.querySelector(`.${CSS.escape(lightTheme)}`)).not.toBeNull();
  expect(document.querySelector(`.${CSS.escape(darkTheme)}`)).toBeNull();
});

test('need you counts the approval run and has no button', async () => {
  const sb = home();
  const log = openLog(sb);
  log.insertRun(runInput({
    run_id: 'run-need',
    ticket: 'FE-200',
    repo: 'example-frontend',
    flow: 'A',
    status: 'awaiting_approval',
    started_at: '2026-03-09T00:00:00.000Z',
  }));
  log.appendEvent({
    run_id: 'run-need',
    type: 'run_stop',
    started_at: '2026-03-09T00:00:00.000Z',
    status: 'awaiting_approval',
    payload: { next: 'factory approve' },
  });
  log.close();
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  renderAt(await readListView({
    reader,
    env: sb.env,
    nowMs: NOW_MS,
    nowIso: NOW,
    processTable: createFakeProcessTable(),
  }));
  const region = await screen.findByRole('region', { name: 'Need you' });
  expect(region.textContent).toContain('1');
  expect(region.textContent).toContain('approval 1 · needs_human 0');
  expect(region.querySelector('button')).toBeNull();
});

test('active tile shows the one phase run', async () => {
  renderAt(await fixtureView());
  const active = await screen.findByRole('region', { name: 'Active' });
  expect(active.textContent).toContain('1');
  expect(active.textContent).toContain('building');
  expect(active.textContent).toContain('FE-101');
  expect(active.textContent).not.toContain('implement');

  cleanup();
  vi.unstubAllGlobals();
  renderAt({
    schema_version: 1,
    runs: [runCard({
      run_id: 'run-103',
      ticket: 'FE-103',
      flow: 'E',
      status: 'passed',
      cost: '$1.00 reported',
      duration: '1h 0m 0s',
      tokens: '1050',
    })],
    active: { count: 0 },
    week: { count: 1, cost: '$1.00 reported' },
  });
  const empty = await screen.findByRole('region', { name: 'Active' });
  expect(empty.textContent).toContain('0');
  expect(empty.textContent).not.toContain('implement');
});

test('seven day tile counts two runs and 1.25 reported plus est', async () => {
  const sb = home();
  const log = openLog(sb);
  seedThree(log);
  writeTicket(sb.env);
  log.close();
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const view = await readListView({
    reader,
    env: sb.env,
    nowMs: NOW_MS,
    nowIso: NOW,
    processTable: createFakeProcessTable(),
  });
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ deps: createFakeDeps({ start: NOW_MS }) }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  const port = listenInfo(server).port;
  // The list page tests start MSW. This request is the real inspect server.
  mockServer.close();
  let body: unknown;
  try {
    body = await httpGet(port, '/api/list');
  } finally {
    mockServer.listen({ onUnhandledFrame: 'error' });
  }
  expect(body).toEqual({
    ...view,
    server: {
      host: '127.0.0.1',
      port,
      factory_version: '0.1.0',
      db_schema_version: 1,
      poll_interval_ms: 1000,
    },
  });
  renderAt(body);
  const week = await screen.findByRole('region', { name: '7 days' });
  expect(week.textContent).toContain('2');
  expect(week.textContent).toContain('$1.25');
  expect(week.textContent).toContain('reported + est.');
  expect(week.textContent).not.toContain('$5.00');
});

test('search FE-102 leaves FE-102', async () => {
  const router = renderAt(await fixtureView());
  await shown();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'FE-102' } });
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['FE-102']);
  expect(router.state.location.pathname).toBe('/runs');
  expect(router.state.location.search).not.toContain('FE-102');
});

test('flow and status filters write and read the runs hash', async () => {
  const body = await fixtureView();
  window.location.hash = '#/runs';
  stubList(withServer(body));
  const router = createHashRouter(routes);
  render(<RouterProvider router={router} />);
  await shown();
  expect(window.location.hash).toBe('#/runs');
  fireEvent.click(chip('Flow', 'A'));
  fireEvent.click(chip('Status', 'stopped'));
  expect(window.location.hash).toBe('#/runs?flow=A&status=stopped');

  cleanup();
  router.dispose();
  window.location.hash = '#/runs?flow=A&status=killed';
  stubList(withServer(body));
  const filtered = createHashRouter(routes);
  render(<RouterProvider router={filtered} />);
  await screen.findByRole('region', { name: 'Active' });
  expect(screen.queryByRole('article')).toBeNull();

  cleanup();
  filtered.dispose();
  window.location.hash = '#/runs?flow=all&status=all';
  stubList(withServer(body));
  const all = createHashRouter(routes);
  render(<RouterProvider router={all} />);
  const articles = await shown();
  expect(articles.map((article) => article.getAttribute('aria-label'))).toEqual(['FE-103', 'FE-101', 'FE-102']);
  expect(window.location.hash).toBe('#/runs?flow=all&status=all');
  all.dispose();
});

function laneItem(article: HTMLElement, label: string): HTMLElement {
  const item = within(article).getAllByRole('listitem').find((li) => li.textContent === label);
  if (item === undefined) throw new Error(`missing lane ${label}`);
  return item;
}

test('FE-101 shows repo, tier, start, duration, fix loops and the draft PR', async () => {
  vi.setSystemTime(new Date('2026-03-10T02:02:00.000Z'));
  renderAt(listPayload([
    runCard({
      ticket: 'FE-101',
      repo: 'example-frontend',
      tier: 'T1',
      started_at: '2026-03-09T17:02:00.000Z',
      duration: '9m 12s',
      fix_loops: { count: 1, cap: 2 },
      pr: { number: 214, url: 'https://example.invalid/pull/214' },
    }),
    runCard({
      run_id: 'run-2',
      ticket: 'FE-102',
      fix_loops: { count: 3, cap: null },
    }),
  ]));
  const first = await screen.findByRole('article', { name: 'FE-101' });
  expect(first.textContent).toContain('example-frontend');
  expect(first.textContent).toContain('T1');
  expect(first.textContent).toContain('started 17:02 \u00b7 9h ago');
  expect(first.textContent).toContain('9m 12s');
  expect(first.textContent).toContain('fix loops 1/2');
  expect(first.textContent).toContain('PR #214');
  const second = screen.getByRole('article', { name: 'FE-102' });
  expect(second.textContent).not.toContain('T1');
  expect(second.textContent).not.toContain('PR #');
  expect(second.textContent).not.toContain('3 /');
  expect(second.textContent).not.toMatch(/\d{2}:\d{2}/);
});

test('lane bar state is on the lane', async () => {
  renderAt(listPayload([
    runCard({
      ticket: 'FE-301',
      lanes: { ...LANE_PENDING, router: 'done', builder: 'running' },
    }),
    runCard({
      run_id: 'run-2',
      ticket: 'FE-302',
      lanes: { ...LANE_PENDING, gates: 'failed' },
    }),
  ]));
  const first = await screen.findByRole('article', { name: 'FE-301' });
  expect(laneItem(first, 'router').getAttribute('data-state')).toBe('done');
  expect(laneItem(first, 'builder').getAttribute('data-state')).toBe('running');
  for (const label of ['planner', 'gates', 'verify', 'review']) {
    expect(laneItem(first, label).getAttribute('data-state')).toBe('pending');
  }
  const second = screen.getByRole('article', { name: 'FE-302' });
  expect(laneItem(second, 'gates').getAttribute('data-state')).toBe('failed');
});

test('flow F title is the PR and the ticket sits on the started line', async () => {
  vi.setSystemTime(new Date('2026-03-10T02:02:00.000Z'));
  renderAt(listPayload([
    runCard({
      ticket: 'FE-140',
      flow: 'F',
      started_at: '2026-03-09T17:02:00.000Z',
      pr: { number: 213 },
    }),
  ]));
  const card = await screen.findByRole('article', { name: 'FE-140' });
  expect(within(card).getByRole('heading', { level: 2 }).textContent).toBe('PR #213');
  expect(card.textContent).toContain('ticket FE-140');
  expect(card.textContent).toContain('started 17:02 \u00b7 9h ago');
});

test('search PR 214 leaves that run', async () => {
  renderAt(listPayload([
    runCard({ ticket: 'FE-101', pr: { number: 214 } }),
    runCard({ run_id: 'run-2', ticket: 'FE-102' }),
  ]));
  await shown();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: '214' } });
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['FE-101']);
});

test('status subline is budget, reason, live step, stale step, then next', async () => {
  renderAt(listPayload([
    runCard({ ticket: 'FE-401', status: 'budget', cap_usd_effective: 6 }),
    runCard({ run_id: 'run-2', ticket: 'FE-402', status: 'refused', reason: 'Tier T2 is refused.' }),
    runCard({
      run_id: 'run-3',
      ticket: 'FE-403',
      status: 'building',
      step: 'implement',
      attempt: 2,
      stale: false,
    }),
    runCard({
      run_id: 'run-4',
      ticket: 'FE-404',
      status: 'building',
      step: 'implement',
      attempt: 2,
      stale: true,
    }),
    runCard({ run_id: 'run-5', ticket: 'FE-405', status: 'killed', next: 'factory resume' }),
  ]));
  await screen.findByRole('article', { name: 'FE-401' });
  expect(within(screen.getByRole('article', { name: 'FE-401' })).getByText('cap $6.00 reached').textContent).toBe('cap $6.00 reached');
  expect(within(screen.getByRole('article', { name: 'FE-402' })).getByText('Tier T2 is refused.').textContent).toBe('Tier T2 is refused.');
  expect(within(screen.getByRole('article', { name: 'FE-403' })).getByText('implement #2 \u00b7 live').textContent).toBe('implement #2 \u00b7 live');
  const stale = within(screen.getByRole('article', { name: 'FE-404' })).getByText('implement #2');
  expect(stale.textContent).toBe('implement #2');
  expect(stale.textContent).not.toContain('live');
  expect(within(screen.getByRole('article', { name: 'FE-405' })).getByText('factory resume').textContent).toBe('factory resume');
});

test('footer shows the count, version, schema, address and poll interval', async () => {
  renderAt(listPayload([runCard({ ticket: 'FE-501' }), runCard({ run_id: 'run-2', ticket: 'FE-502' }), runCard({ run_id: 'run-3', ticket: 'FE-503' })]));
  const footer = await screen.findByRole('contentinfo');
  expect(footer.textContent).toContain('Showing 3 of 3 runs');
  expect(footer.textContent).toContain('factory 0.1.0');
  expect(footer.textContent).toContain('schema v1');
  expect(footer.textContent).toContain('127.0.0.1:4317');
  expect(footer.textContent).toContain('polling every 1 s');
  expect(footer.textContent).toContain('No buttons here change runs, files, PRs or Jira.');
  cleanup();
  vi.unstubAllGlobals();
  renderAt(listPayload(
    [runCard({ ticket: 'FE-501' })],
    { ...FIXTURE_SERVER, db_schema_version: null },
  ));
  const missing = await screen.findByRole('contentinfo');
  expect(missing.textContent).not.toContain('schema v');
  expect(missing.textContent).toContain('factory 0.1.0');
  expect(missing.textContent).toContain('127.0.0.1:4317');
  expect(missing.textContent).toContain('polling every 1 s');
  expect(missing.textContent).not.toContain('default port');
});

test('the list polls once per interval', async () => {
  usePollClock();
  const poll = mockRunList([
    listPayload([runCard({ ticket: 'FE-101' })]),
    listPayload([runCard({ ticket: 'FE-101' }), runCard({ run_id: 'run-2', ticket: 'FE-102' })]),
  ]);
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/runs'] })} />);
  await advance(0);
  expect(screen.getByRole('article', { name: 'FE-101' })).toBeTruthy();
  await advance(1000);
  expect(screen.getByRole('article', { name: 'FE-102' })).toBeTruthy();
  expect(poll.requests()).toBe(2);
  expect(screen.getByRole('article', { name: 'FE-102' })).toBeTruthy();
  expect(poll.requests()).toBe(2);
});

test('a poll does not start while the previous poll is in flight', async () => {
  usePollClock();
  let release: (response: Response) => void = () => {};
  const held = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const poll = mockRunList([
    listPayload([runCard({ ticket: 'FE-101' })]),
    held,
    listPayload([runCard({ ticket: 'FE-101' }), runCard({ run_id: 'run-2', ticket: 'FE-102' })]),
  ]);
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/runs'] })} />);
  await advance(0);
  expect(screen.getByRole('article', { name: 'FE-101' })).toBeTruthy();
  const started = poll.requests();
  await advance(1000);
  expect(poll.requests()).toBe(started + 1);
  await advance(1000);
  expect(poll.requests()).toBe(started + 1);
  release(HttpResponse.json(listPayload([
    runCard({ ticket: 'FE-101' }),
    runCard({ run_id: 'run-2', ticket: 'FE-102' }),
  ])));
  await advance(0);
  await advance(1000);
  expect(poll.requests()).toBe(started + 2);
});

test('a failed poll keeps the last list', async () => {
  usePollClock();
  mockRunList([
    listPayload([runCard({ ticket: 'FE-101' })]),
    new HttpResponse(null, { status: 500 }),
  ]);
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/runs'] })} />);
  await advance(0);
  expect(screen.getByRole('article', { name: 'FE-101' })).toBeTruthy();
  expect(screen.getByRole('contentinfo').textContent).toContain('factory 0.1.0');
  await advance(1000);
  expect(screen.getByRole('article', { name: 'FE-101' })).toBeTruthy();
  expect(screen.queryAllByRole('article')).not.toHaveLength(0);
  expect(screen.getByRole('contentinfo').textContent).toContain('factory 0.1.0');
});

test('a poll keeps the hash, the flow filter and the search box', async () => {
  usePollClock();
  window.location.hash = '#/runs?flow=A&status=all';
  mockRunList([
    listPayload([runCard({ ticket: 'FE-101', flow: 'A' })]),
    listPayload([
      runCard({ ticket: 'FE-101', flow: 'A' }),
      runCard({ run_id: 'run-2', ticket: 'FE-102', flow: 'E' }),
    ]),
  ]);
  const router = createHashRouter(routes);
  render(<RouterProvider router={router} />);
  await advance(0);
  fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'FE-101' } });
  await advance(1000);
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['FE-101']);
  expect(screen.getByRole('contentinfo').textContent).toContain('Showing 1 of 2 runs');
  expect(window.location.hash).toBe('#/runs?flow=A&status=all');
  expect(screen.getByRole('textbox', { name: 'Search' })).toHaveProperty('value', 'FE-101');
  router.dispose();
});
