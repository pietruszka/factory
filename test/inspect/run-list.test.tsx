// @vitest-environment jsdom
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { http as mockHttp, HttpResponse } from 'msw';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, openEventLogReadOnly, type EventLog } from '../../src/event-log/open';
import { RUN_STATUSES } from '../../src/event-log/schema';
import { readListView, type ListView } from '../../src/inspect/list-view';
import { createFakeProcessTable } from '../../src/ports/process-table';
import { runFolderPath } from '../../src/run-folder/path';
import { click } from '../support/click';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { createFakeDeps } from '../support/fake-deps';
import { EMPTY_TOTALS } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, mockRunDetail, mockRunList, server as mockServer } from '../support/msw';
import { openAt } from '../support/render-routes';
import { aliveProcess, cleanupStatusTest, pointEnvAt } from '../support/status';
import { see, text } from '../support/text';
import { matchesStatus } from '../../ui/views/run-list/display';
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
  reproducing: 'live',
  drafting: 'live',
  context: 'live',
  grilling: 'live',
  mockup: 'live',
  awaiting_mockup_approval: 'human',
  changes_requested: 'amber',
  passed: 'ok',
  approved: 'ok',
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
  abandoned: 'neutral',
};

const LANE_PENDING = {
  router: 'pending',
  planner: 'pending',
  builder: 'pending',
  gates: 'pending',
  verifiers: 'pending',
  reviewer: 'pending',
} as const;

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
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
  const folder = join(runFolderPath(env, 'example-frontend', 'FE-101'), 'runs', 'run-101');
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
  const live = aliveProcess(log, 'run-101', NOW);
  log.close();
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  return readListView({
    reader,
    env: sb.env,
    nowMs: NOW_MS,
    nowIso: NOW,
    processTable: live,
  });
}

function renderAt(body: unknown, entry = '/runs', server: typeof DEFAULT_SERVER = DEFAULT_SERVER) {
  mockRunList([body], server);
  return openAt(entry);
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

function listPayload(runs: unknown[]) {
  return { schema_version: 1, runs, active: { count: 0 }, week: { count: 0, cost: DASH } };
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

const CARD_FIELD = /\.(title|status|flow|cost-label|cost|duration|tokens|repo|tier|summary|meta|fix-loops|subline|lane\.[^.]+)$/;

function isCard(id: string): boolean {
  return id.startsWith('run-list.card.') && !CARD_FIELD.test(id);
}

async function shown(): Promise<HTMLElement[]> {
  await screen.findByTestId('run-list.tiles.active');
  return screen.queryAllByTestId(isCard);
}

function cardIds(): string[] {
  return screen.queryAllByTestId(isCard).map((card) => card.getAttribute('data-testid') ?? '');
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
  expect(articles.map((article) => article.getAttribute('data-testid'))).toEqual(['run-list.card.FE-103', 'run-list.card.FE-101', 'run-list.card.FE-102']);
  expect(text('run-list.card.FE-103.flow')).toBe('E');
  expect(text('run-list.card.FE-103.status')).toBe('passed');
  expect(text('run-list.card.FE-103.cost')).toBe('$1.00');
  expect(text('run-list.card.FE-103.cost-label')).toBe('reported');
  expect(text('run-list.card.FE-103.duration')).toBe('1h 0m 0s');
  expect(text('run-list.card.FE-103.tokens')).toBe('1.05k');
  expect(text('run-list.card.FE-101.flow')).toBe('A');
  expect(text('run-list.card.FE-101.status')).toBe('building');
  expect(text('run-list.card.FE-101.cost')).toBe('$0.25');
  expect(text('run-list.card.FE-101.cost-label')).toBe('est.');
  expect(text('run-list.card.FE-101.duration')).toBe('72h 0m 0s');
  expect(text('run-list.card.FE-101.tokens')).toBe(DASH);
  expect(text('run-list.card.FE-101.summary')).toBe('Add list view');
  expect(text('run-list.card.FE-102.flow')).toBe('H');
  expect(text('run-list.card.FE-102.status')).toBe('killed');
  expect(text('run-list.card.FE-102.cost')).toBe('$5.00');
  expect(text('run-list.card.FE-102.cost-label')).toBe('reported');
  expect(text('run-list.card.FE-102.duration')).toBe('30s');
  expect(text('run-list.card.FE-102.tokens')).toBe(DASH);
  for (const ticket of ['FE-103', 'FE-101', 'FE-102']) {
    expect(text(`run-list.card.${ticket}.lane.router`)).toBe('router');
    expect(text(`run-list.card.${ticket}.lane.planner`)).toBe('planner');
    expect(text(`run-list.card.${ticket}.lane.builder`)).toBe('builder');
    expect(text(`run-list.card.${ticket}.lane.gates`)).toBe('gates');
    expect(text(`run-list.card.${ticket}.lane.verifiers`)).toBe('verify');
    expect(text(`run-list.card.${ticket}.lane.reviewer`)).toBe('review');
  }
});

test('status filter stopped leaves FE-102', async () => {
  renderAt(await fixtureView());
  await shown();
  click('run-list.filters.status.stopped');
  expect(cardIds()).toEqual(['run-list.card.FE-102']);
});

test('flow filter A leaves FE-101', async () => {
  renderAt(await fixtureView());
  await shown();
  click('run-list.filters.flow.A');
  expect(cardIds()).toEqual(['run-list.card.FE-101']);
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
    const badge = screen.getByTestId(`run-list.card.T-${status}.status`);
    expect(badge.getAttribute('data-variant')).toBe(VARIANTS[status]);
    expect(text(`run-list.card.T-${status}.status`)).toBe(status);
  }
  expect(matchesStatus('abandoned', 'active')).toBe(false);
});

test('request summary comes from ticket.json', async () => {
  renderAt(await fixtureView());
  await shown();
  expect(text('run-list.card.FE-101.summary')).toBe('Add list view');
  expect(text('run-list.card.FE-102.title')).toBe('FE-102');
  expect(screen.queryByTestId('run-list.card.FE-102.summary')).toBeNull();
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
  expect(screen.getByTestId('app.nav.runs').getAttribute('href')).toBe('/runs');
});

test('theme root class toggles from dark to light', async () => {
  renderAt(await fixtureView());
  await shown();
  expect(document.querySelector(`.${CSS.escape(darkTheme)}`)).not.toBeNull();
  click('app.theme');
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
  await screen.findByTestId('run-list.tiles.need-you');
  expect(text('run-list.tiles.need-you.count')).toBe('1');
  expect(text('run-list.tiles.need-you.sub')).toBe('approval 1 \u00b7 needs_human 0');
  expect(screen.getByTestId('run-list.tiles.need-you').querySelector('button')).toBeNull();
});

test('active tile shows the one phase run', async () => {
  renderAt(await fixtureView());
  await screen.findByTestId('run-list.tiles.active');
  expect(text('run-list.tiles.active.count')).toBe('1');
  expect(text('run-list.tiles.active.sub')).toBe('building \u00b7 FE-101');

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
  await screen.findByTestId('run-list.tiles.active');
  expect(text('run-list.tiles.active.count')).toBe('0');
  expect(screen.queryByTestId('run-list.tiles.active.sub')).toBeNull();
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
  let listed: unknown;
  let info: unknown;
  try {
    listed = await httpGet(port, '/api/list');
    info = await httpGet(port, '/api/server');
  } finally {
    mockServer.listen({ onUnhandledFrame: 'error' });
  }
  expect(listed).toEqual(view);
  expect(info).toEqual({
    schema_version: 1,
    server: {
      host: '127.0.0.1',
      port,
      factory_version: '0.1.0',
      db_schema_version: 5,
      poll_interval_ms: 1000,
      editor: 'vscode',
    },
  });
  renderAt(listed);
  await screen.findByTestId('run-list.tiles.week');
  expect(text('run-list.tiles.week.heading')).toBe('2 runs \u00b7 7 days');
  expect(text('run-list.tiles.week.cost')).toBe('$1.25');
  expect(text('run-list.tiles.week.cost-label')).toBe('reported + est.');
});

test('search FE-102 leaves FE-102', async () => {
  const router = renderAt(await fixtureView());
  await shown();
  fireEvent.change(screen.getByTestId('run-list.filters.search'), { target: { value: 'FE-102' } });
  expect(cardIds()).toEqual(['run-list.card.FE-102']);
  expect(router.state.location.pathname).toBe('/runs');
  expect(router.state.location.search).not.toContain('FE-102');
});

test('flow and status filters write and read the runs search', async () => {
  const body = await fixtureView();
  window.history.pushState({}, '', '/runs');
  mockRunList([body]);
  const router = createBrowserRouter(routes);
  render(<RouterProvider router={router} />);
  await shown();
  expect(window.location.pathname).toBe('/runs');
  expect(window.location.search).toBe('');
  click('run-list.filters.flow.A');
  click('run-list.filters.status.stopped');
  expect(window.location.pathname).toBe('/runs');
  expect(window.location.search).toBe('?flow=A&status=stopped');

  cleanup();
  router.dispose();
  window.history.pushState({}, '', '/runs?flow=A&status=killed');
  mockRunList([body]);
  const filtered = createBrowserRouter(routes);
  render(<RouterProvider router={filtered} />);
  await screen.findByTestId('run-list.tiles.active');
  expect(cardIds()).toEqual([]);

  cleanup();
  filtered.dispose();
  window.history.pushState({}, '', '/runs?flow=all&status=all');
  mockRunList([body]);
  const all = createBrowserRouter(routes);
  render(<RouterProvider router={all} />);
  const articles = await shown();
  expect(articles.map((article) => article.getAttribute('data-testid'))).toEqual(['run-list.card.FE-103', 'run-list.card.FE-101', 'run-list.card.FE-102']);
  expect(window.location.pathname).toBe('/runs');
  expect(window.location.search).toBe('?flow=all&status=all');
  all.dispose();
});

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
  await screen.findByTestId('run-list.card.FE-101');
  expect(text('run-list.card.FE-101.repo')).toBe('example-frontend');
  expect(text('run-list.card.FE-101.tier')).toBe('T1');
  expect(text('run-list.card.FE-101.meta')).toBe('started 17:02 \u00b7 9h ago \u00b7 PR #214');
  expect(text('run-list.card.FE-101.duration')).toBe('9m 12s');
  expect(text('run-list.card.FE-101.fix-loops')).toBe('fix loops 1/2');
  expect(screen.queryByTestId('run-list.card.FE-102.tier')).toBeNull();
  expect(screen.queryByTestId('run-list.card.FE-102.meta')).toBeNull();
  expect(screen.queryByTestId('run-list.card.FE-102.fix-loops')).toBeNull();
});

test('a run with several pull requests shows how many, and a search finds each', async () => {
  renderAt(listPayload([
    runCard({ ticket: 'FE-131', pr: { number: 214 }, prs: [212, 213, 214], fix_loops: { count: 3, cap: 2, per_part: true } }),
    runCard({ run_id: 'run-2', ticket: 'FE-102', pr: { number: 9 } }),
  ]));
  expect(await see('run-list.card.FE-131.meta')).toBe('3 PRs');
  expect(text('run-list.card.FE-131.fix-loops')).toBe('fix loops 3');
  fireEvent.change(screen.getByTestId('run-list.filters.search'), { target: { value: 'PR #212' } });
  expect(screen.queryByTestId('run-list.card.FE-102')).toBeNull();
  expect(text('run-list.card.FE-131.title')).toBe('FE-131');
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
  await screen.findByTestId('run-list.card.FE-301');
  expect(screen.getByTestId('run-list.card.FE-301.lane.router').getAttribute('data-state')).toBe('done');
  expect(screen.getByTestId('run-list.card.FE-301.lane.builder').getAttribute('data-state')).toBe('running');
  for (const name of ['planner', 'gates', 'verifiers', 'reviewer']) {
    expect(screen.getByTestId(`run-list.card.FE-301.lane.${name}`).getAttribute('data-state')).toBe('pending');
  }
  expect(screen.getByTestId('run-list.card.FE-302.lane.gates').getAttribute('data-state')).toBe('failed');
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
  await screen.findByTestId('run-list.card.FE-140');
  expect(text('run-list.card.FE-140.title')).toBe('PR #213');
  expect(text('run-list.card.FE-140.meta')).toBe('started 17:02 \u00b7 9h ago \u00b7 ticket FE-140');
});

test('search PR 214 leaves that run', async () => {
  renderAt(listPayload([
    runCard({ ticket: 'FE-101', pr: { number: 214 } }),
    runCard({ run_id: 'run-2', ticket: 'FE-102' }),
  ]));
  await shown();
  fireEvent.change(screen.getByTestId('run-list.filters.search'), { target: { value: '214' } });
  expect(cardIds()).toEqual(['run-list.card.FE-101']);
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
  await screen.findByTestId('run-list.card.FE-401');
  expect(text('run-list.card.FE-401.subline')).toBe('cap $6.00 reached');
  expect(text('run-list.card.FE-402.subline')).toBe('Tier T2 is refused.');
  expect(text('run-list.card.FE-403.subline')).toBe('implement #2 \u00b7 live');
  expect(text('run-list.card.FE-404.subline')).toBe('implement #2');
  expect(text('run-list.card.FE-405.subline')).toBe('factory resume');
});

test('footer shows the count, version, schema, address and poll interval', async () => {
  renderAt(listPayload([runCard({ ticket: 'FE-501' }), runCard({ run_id: 'run-2', ticket: 'FE-502' }), runCard({ run_id: 'run-3', ticket: 'FE-503' })]));
  await screen.findByTestId('run-list.footer');
  expect(text('run-list.footer.line')).toBe('Showing 3 of 3 runs \u00b7 factory 0.1.0 \u00b7 schema v1 \u00b7 127.0.0.1:4317 \u00b7 polling every 1 s');
  expect(text('run-list.footer.note')).toBe('No buttons here change runs, files, PRs or Jira.');
  cleanup();
  vi.unstubAllGlobals();
  renderAt(
    listPayload([runCard({ ticket: 'FE-501' })]),
    '/runs',
    { ...DEFAULT_SERVER, db_schema_version: null },
  );
  await screen.findByTestId('run-list.footer');
  expect(text('run-list.footer.line')).toBe('Showing 1 of 1 runs \u00b7 factory 0.1.0 \u00b7 127.0.0.1:4317 \u00b7 polling every 1 s');
});

test('/runs shows runs when GET /api/server fails', async () => {
  mockRunList([listPayload([runCard({ ticket: 'FE-101' })])]);
  // A stale inspect build has no /api/server route. With a built UI it answers 200 HTML.
  mockServer.use(mockHttp.get('/api/server', () => new HttpResponse('<!doctype html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  })));
  openAt('/runs');
  await screen.findByTestId('run-list.card.FE-101');
  expect(text('run-list.footer.line')).toBe('Showing 1 of 1 runs');
  expect(text('app.chip.server')).toBe('read-only');
});

test('the list polls once per interval', async () => {
  usePollClock();
  const poll = mockRunList([
    listPayload([runCard({ ticket: 'FE-101' })]),
    listPayload([runCard({ ticket: 'FE-101' }), runCard({ run_id: 'run-2', ticket: 'FE-102' })]),
  ]);
  openAt('/runs');
  await advance(0);
  expect(cardIds()).toEqual(['run-list.card.FE-101']);
  expect(text('app.chip.server')).toBe('read-only \u00b7 127.0.0.1:4317');
  await advance(1000);
  expect(cardIds()).toEqual(['run-list.card.FE-101', 'run-list.card.FE-102']);
  expect(poll.requests()).toBe(2);
  expect(poll.serverRequests()).toBe(1);
});

test('the run page does not call GET /api/list', async () => {
  usePollClock();
  const poll = mockRunList([listPayload([runCard({ ticket: 'FE-101', run_id: 'run-1' })])]);
  mockServer.use(
    mockHttp.get('/api/runs/:runId/events', () => new HttpResponse(null, { status: 500 })),
    mockHttp.get('/api/runs/:runId', () => new HttpResponse(null, { status: 500 })),
  );
  openAt('/runs/run-1');
  await advance(0);
  expect(text('app.chip.server')).toBe('read-only \u00b7 127.0.0.1:4317');
  expect(poll.requests()).toBe(0);
  expect(poll.serverRequests()).toBe(1);
  await advance(1000);
  await advance(1000);
  expect(poll.requests()).toBe(0);
  expect(poll.serverRequests()).toBe(1);
});

test('the step page does not call GET /api/list', async () => {
  usePollClock();
  const poll = mockRunList([listPayload([runCard({ ticket: 'FE-101', run_id: 'run-1' })])]);
  mockServer.use(
    mockHttp.get('/api/runs/:runId/events', () => new HttpResponse(null, { status: 500 })),
    mockHttp.get('/api/runs/:runId/steps/:step/:attempt', () => new HttpResponse(null, { status: 500 })),
    mockHttp.get('/api/runs/:runId', () => new HttpResponse(null, { status: 500 })),
  );
  openAt('/runs/run-1/steps/build/1');
  await advance(0);
  expect(text('app.chip.server')).toBe('read-only \u00b7 127.0.0.1:4317');
  expect(poll.requests()).toBe(0);
  expect(poll.serverRequests()).toBe(1);
  await advance(1000);
  await advance(1000);
  expect(poll.requests()).toBe(0);
  expect(poll.serverRequests()).toBe(1);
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
  openAt('/runs');
  await advance(0);
  expect(cardIds()).toEqual(['run-list.card.FE-101']);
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
  openAt('/runs');
  await advance(0);
  expect(cardIds()).toEqual(['run-list.card.FE-101']);
  expect(text('run-list.footer.line')).toBe('Showing 1 of 1 runs \u00b7 factory 0.1.0 \u00b7 schema v1 \u00b7 127.0.0.1:4317 \u00b7 polling every 1 s');
  await advance(1000);
  expect(cardIds()).toEqual(['run-list.card.FE-101']);
  expect(text('run-list.footer.line')).toBe('Showing 1 of 1 runs \u00b7 factory 0.1.0 \u00b7 schema v1 \u00b7 127.0.0.1:4317 \u00b7 polling every 1 s');
});

test('a poll keeps the search, the flow filter and the search box', async () => {
  usePollClock();
  window.history.pushState({}, '', '/runs?flow=A&status=all');
  mockRunList([
    listPayload([runCard({ ticket: 'FE-101', flow: 'A' })]),
    listPayload([
      runCard({ ticket: 'FE-101', flow: 'A' }),
      runCard({ run_id: 'run-2', ticket: 'FE-102', flow: 'E' }),
    ]),
  ]);
  const router = createBrowserRouter(routes);
  render(<RouterProvider router={router} />);
  await advance(0);
  fireEvent.change(screen.getByTestId('run-list.filters.search'), { target: { value: 'FE-101' } });
  await advance(1000);
  expect(cardIds()).toEqual(['run-list.card.FE-101']);
  expect(text('run-list.footer.line')).toBe('Showing 1 of 2 runs \u00b7 factory 0.1.0 \u00b7 schema v1 \u00b7 127.0.0.1:4317 \u00b7 polling every 1 s');
  expect(window.location.pathname).toBe('/runs');
  expect(window.location.search).toBe('?flow=A&status=all');
  expect(screen.getByTestId('run-list.filters.search')).toHaveProperty('value', 'FE-101');
  router.dispose();
});

function detailBody(ticket: string, runId: string) {
  return {
    schema_version: 1,
    run: {
      run_id: runId,
      ticket,
      repo: 'example-frontend',
      flow: 'A',
      status: 'passed',
      tier: null,
      base_commit: 'abc1234',
      config_hash: '0123456789abcdef',
      summary: null,
      started_at: '2026-12-01T00:00:00.000Z',
      ended_at: '2026-12-01T00:01:00.000Z',
      duration: '1m 0s',
      approval_wait: null,
      approval_from: null,
      approved_line: null,
      approval_ended_at: null,
      marks: [],
      cost: DASH,
      stale: false,
      last_event_at: '2026-12-01T00:01:00.000Z',
      pr: null,
      fix_loops: { count: 0, cap: 2 },
      totals: EMPTY_TOTALS,
      steps: [],
      approvals: [],
      gaps: [],
      worktree: null,
      app_run: null,
    },
  };
}

test('the run card opens run-123', async () => {
  window.history.pushState({}, '', '/runs');
  mockRunList([listPayload([runCard({ ticket: 'FE-123', run_id: 'run-123' })])]);
  mockRunDetail(detailBody('FE-123', 'run-123'));
  const router = createBrowserRouter(routes);
  render(<RouterProvider router={router} />);
  await screen.findByTestId('run-list.card.FE-123');
  click('run-list.card.FE-123');
  expect(window.location.pathname).toBe('/runs/run-123');
  await screen.findByTestId('run-detail.header.title');
  expect(text('run-detail.header.title')).toBe('FE-123');
  router.dispose();
});

test('a flow F card links to its run id', async () => {
  window.history.pushState({}, '', '/runs');
  mockRunList([listPayload([runCard({ ticket: 'FE-123', run_id: 'run-123', flow: 'F', pr: { number: 212 } })])]);
  mockRunDetail(detailBody('FE-123', 'run-123'));
  const router = createBrowserRouter(routes);
  render(<RouterProvider router={router} />);
  await screen.findByTestId('run-list.card.FE-123.title');
  expect(text('run-list.card.FE-123.title')).toBe('PR #212');
  click('run-list.card.FE-123');
  expect(window.location.pathname).toBe('/runs/run-123');
  router.dispose();
});

test('a card with no ticket links to its run id', async () => {
  renderAt(listPayload([runCard({ ticket: null, run_id: 'run-x' })]));
  await screen.findByTestId('run-list.card.run-x');
  expect(screen.getByTestId('run-list.card.run-x').getAttribute('href')).toBe('/runs/run-x');
});

test('a card with no run id is not a link', async () => {
  renderAt(listPayload([runCard({ ticket: 'FE-101', run_id: null })]));
  await screen.findByTestId('run-list.card.FE-101');
  expect(screen.getByTestId('run-list.card.FE-101').tagName).toBe('ARTICLE');
});
