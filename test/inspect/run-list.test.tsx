// @vitest-environment jsdom
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { routes } from '../../ui/routes';
import { darkTheme, lightTheme } from '../../ui/theme.css';

const NOW = '2026-03-10T00:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const LANES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;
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

afterEach(async () => {
  cleanup();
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

function renderAt(body: unknown, entry = '/runs') {
  stubList(body);
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  return router;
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
  expect(first?.textContent).toContain('$1.00 reported');
  expect(first?.textContent).toContain('1h 0m 0s');
  expect(first?.textContent).toContain('1050');
  expect(second?.textContent).toContain('A');
  expect(second?.textContent).toContain('building');
  expect(second?.textContent).toContain('$0.25 est.');
  expect(second?.textContent).toContain('72h 0m 0s');
  expect(second?.textContent).toContain(DASH);
  expect(second?.textContent).toContain('Add list view');
  expect(third?.textContent).toContain('H');
  expect(third?.textContent).toContain('killed');
  expect(third?.textContent).toContain('$5.00 reported');
  expect(third?.textContent).toContain('30s');
  expect(third?.textContent).toContain(DASH);
  for (const article of articles) {
    for (const lane of LANES) expect(article.textContent).toContain(lane);
  }
});

test('status filter killed leaves FE-102', async () => {
  renderAt(await fixtureView());
  await shown();
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'killed' } });
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['FE-102']);
});

test('flow filter A leaves FE-101', async () => {
  renderAt(await fixtureView());
  await shown();
  fireEvent.change(screen.getByRole('combobox', { name: 'Flow' }), { target: { value: 'A' } });
  expect(screen.getAllByRole('article').map((article) => article.getAttribute('aria-label'))).toEqual(['FE-101']);
});

test('breach badge is solid and passed badge is ok', async () => {
  const runs = RUN_STATUSES.map((status) => ({
    ticket: `T-${status}`,
    flow: 'A',
    status,
    summary: null,
    cost: DASH,
    duration: '30s',
    tokens: DASH,
    step: null,
    next: null,
    last_event_at: '2026-03-08T00:00:00.000Z',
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

test('need you shows factory approve and has no button', async () => {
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
  expect(region.textContent).toContain('factory approve');
  expect(region.querySelector('button')).toBeNull();
});

test('active tile shows the one phase run', async () => {
  renderAt(await fixtureView());
  const active = await screen.findByRole('region', { name: 'Active' });
  expect(active.textContent).toContain('1');
  expect(active.textContent).toContain('building');
  expect(active.textContent).toContain('implement');
  expect(active.textContent).toContain('FE-101');

  cleanup();
  vi.unstubAllGlobals();
  renderAt({
    schema_version: 1,
    runs: [{
      ticket: 'FE-103',
      flow: 'E',
      status: 'passed',
      summary: null,
      cost: '$1.00 reported',
      duration: '1h 0m 0s',
      tokens: '1050',
      step: null,
      next: null,
      last_event_at: '2026-03-08T00:00:00.000Z',
    }],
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
  const body = await httpGet(port, '/api/list');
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
  expect(week.textContent).toContain('$1.25 reported + est.');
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
  stubList(body);
  const router = createHashRouter(routes);
  render(<RouterProvider router={router} />);
  await shown();
  expect(window.location.hash).toBe('#/runs');
  fireEvent.change(screen.getByRole('combobox', { name: 'Flow' }), { target: { value: 'A' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'killed' } });
  expect(window.location.hash).toBe('#/runs?flow=A&status=killed');

  cleanup();
  router.dispose();
  window.location.hash = '#/runs?flow=A&status=killed';
  stubList(body);
  const filtered = createHashRouter(routes);
  render(<RouterProvider router={filtered} />);
  await screen.findByRole('region', { name: 'Active' });
  expect(screen.queryByRole('article')).toBeNull();

  cleanup();
  filtered.dispose();
  window.location.hash = '#/runs?flow=all&status=all';
  stubList(body);
  const all = createHashRouter(routes);
  render(<RouterProvider router={all} />);
  const articles = await shown();
  expect(articles.map((article) => article.getAttribute('aria-label'))).toEqual(['FE-103', 'FE-101', 'FE-102']);
  expect(window.location.hash).toBe('#/runs?flow=all&status=all');
  all.dispose();
});
