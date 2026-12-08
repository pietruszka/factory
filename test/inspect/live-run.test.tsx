// @vitest-environment jsdom
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { http as mswHttp, HttpResponse } from 'msw';
import { createHashRouter, createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, openEventLogReadOnly, type EventLog } from '../../src/event-log/open';
import { killRun } from '../../src/kill/kill-run';
import { createFakeProcessTable, type FakeProcessTable } from '../../src/ports/process-table';
import type { Spawner } from '../../src/ports/spawner';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps';
import { server as mockServer } from '../support/msw';
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { text } from '../support/text';
import { routes } from '../../ui/routes';

const DASH = '\u2013';
const TICKET = 'FE-148';
const RUN_ID = 'run-148';
const LANES = {
  router: 'pending',
  planner: 'pending',
  builder: 'running',
  gates: 'pending',
  verifiers: 'pending',
  reviewer: 'pending',
} as const;

const goneSpawner: Spawner = {
  spawn: async () => {
    throw new Error('this test starts no children');
  },
  termTree: async () => 'gone',
  killTree: async () => 'gone',
};

let advanced = 0;
let slept = 0;

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
  advanced = 0;
  slept = 0;
  window.location.hash = '';
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function usePollClock(): void {
  vi.unstubAllGlobals();
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
  notifyManager.setScheduler((callback) => {
    act(() => {
      callback();
    });
  });
}

async function advance(ms: number): Promise<void> {
  if (ms > 0) advanced += ms;
  await act(async () => {
    if (ms > 0) vi.advanceTimersByTime(ms);
    await vi.advanceTimersByTimeAsync(0);
  });
}

function sleep(): void {
  slept += 1;
}

function eventRowIds(): string[] {
  return screen.getAllByTestId(/^run-detail\.log\.row\.\d+$/).map((node) => {
    const id = node.getAttribute('data-testid');
    return id === null ? '' : id.slice('run-detail.log.row.'.length);
  });
}

function logEvent(id: number) {
  return {
    id,
    type: 'output',
    step: 'build',
    role: 'builder',
    started_at: '2026-12-01T00:00:00.000Z',
    status: null,
    input_tokens: null,
    output_tokens: null,
    cost: DASH,
    payload: null,
  };
}

function listBody(status: 'building' | 'passed') {
  return {
    schema_version: 1,
    runs: [{
      run_id: RUN_ID,
      repo: 'example-frontend',
      tier: 'T1',
      ticket: TICKET,
      flow: 'A',
      status,
      summary: null,
      cost: DASH,
      duration: '9m 12s',
      tokens: DASH,
      step: 'build',
      attempt: 1,
      next: null,
      last_event_at: '2026-12-01T00:00:00.000Z',
      started_at: '2026-12-01T00:00:00.000Z',
      stale: false,
      reason: null,
      cap_usd_effective: null,
      spent_usd: null,
      pr: null,
      fix_loops: { count: 0, cap: 2 },
      lanes: LANES,
    }],
    active: status === 'building'
      ? { count: 1, status: 'building', step: 'build', ticket: TICKET }
      : { count: 0 },
    week: { count: 1, cost: DASH },
    server: {
      host: '127.0.0.1',
      port: 4317,
      factory_version: '0.1.0',
      db_schema_version: 1,
      poll_interval_ms: 1000,
    },
  };
}

function detailBody(status: 'building' | 'passed') {
  return {
    schema_version: 1,
    run: {
      run_id: RUN_ID,
      ticket: TICKET,
      repo: 'example-frontend',
      flow: 'A',
      status,
      tier: 'T1',
      base_commit: 'abc1234',
      config_hash: '0123456789abcdef',
      summary: null,
      started_at: '2026-12-01T00:00:00.000Z',
      ended_at: status === 'passed' ? '2026-12-01T00:09:12.000Z' : null,
      duration: '9m 12s',
      approval_wait: null,
      approval_from: null,
      marks: [],
      cost: DASH,
      stale: false,
      last_event_at: '2026-12-01T00:00:00.000Z',
      pr: null,
      fix_loops: { count: 0, cap: 2 },
      totals: {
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
      },
      steps: [],
      approvals: [],
      gaps: [],
    },
  };
}

function installLive() {
  const urls: string[] = [];
  let armed = false;
  let status: 'building' | 'passed' = 'building';
  mockServer.use(
    mswHttp.get('/api/list', () => HttpResponse.json(listBody(status))),
    mswHttp.get('/api/runs/:id/events', ({ request }) => {
      const url = new URL(request.url);
      urls.push(`${url.pathname}${url.search}`);
      const since = url.searchParams.get('since');
      const events = armed && since === '6' ? [logEvent(12)] : [logEvent(4), logEvent(5), logEvent(6)];
      return HttpResponse.json({ schema_version: 1, events });
    }),
    mswHttp.get('/api/runs/:id', () => HttpResponse.json(detailBody(status))),
  );
  return {
    arm: () => {
      armed = true;
    },
    pass: () => {
      status = 'passed';
    },
    events: () => urls.length,
    last: () => urls[urls.length - 1] ?? '',
  };
}

function renderLive(): void {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/${TICKET}`] })} />);
}

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

async function start(processTable: FakeProcessTable, deps: FakeDeps): Promise<number> {
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ processTable, deps }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  return listenInfo(server).port;
}

function stubServer(port: number): void {
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://127.0.0.1');
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path: `${url.pathname}${url.search}` }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ ok: true, json: () => Promise.resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown) }));
      });
      req.on('error', reject);
      req.end();
    });
  });
}

async function show(port: number): Promise<void> {
  window.location.hash = `#/${TICKET}`;
  stubServer(port);
  render(<RouterProvider router={createHashRouter(routes)} />);
  await screen.findByTestId('run-detail.header.status');
}

function seedLive(log: EventLog): void {
  log.insertRun(runInput({
    run_id: RUN_ID,
    ticket: TICKET,
    flow: 'A',
    status: 'building',
    repo: 'example-frontend',
    started_at: '2026-12-01T00:00:00.000Z',
  }));
  log.appendProcess({
    run_id: RUN_ID,
    step: 'build',
    pid: 4242,
    command: 'agent --mode ask',
    started_at: '2026-12-01T00:00:00.000Z',
  });
}

async function withoutMockServer(run: () => Promise<void>): Promise<void> {
  mockServer.close();
  const fetchBeforeStub = globalThis.fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = fetchBeforeStub;
    vi.unstubAllGlobals();
    mockServer.listen({ onUnhandledFrame: 'error' });
  }
}

async function openLivePage(): Promise<void> {
  const sb = home();
  const deps = createFakeDeps({ start: Date.parse('2026-12-01T00:00:00.000Z') });
  const log = track(openEventLog({ env: sb.env, deps }));
  seedLive(log);
  log.close();
  const port = await start(createFakeProcessTable(), deps);
  await show(port);
}

test('a new event 12 is on the page one second after it is written', async () => {
  usePollClock();
  const poll = installLive();
  renderLive();
  await advance(0);
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  expect(advanced).toBe(0);
  poll.arm();
  const before = poll.events();
  await advance(1000);
  await advance(0);
  expect(text('run-detail.log.row.12.type')).toBe('output');
  expect(poll.events()).toBe(before + 1);
  expect(poll.last()).toContain('since=6');
  expect(advanced).toBe(1000);
  expect(advanced).not.toBe(3000);
  expect(slept).toBe(0);
  expect(typeof sleep).toBe('function');
});

test('a passed run makes no further events request on the next second', async () => {
  usePollClock();
  const poll = installLive();
  renderLive();
  await advance(0);
  poll.arm();
  await advance(1000);
  await advance(0);
  expect(text('run-detail.log.row.12.type')).toBe('output');
  poll.pass();
  const count = poll.events();
  await advance(1000);
  await advance(0);
  expect(poll.events()).toBe(count);
  expect(advanced).toBe(2000);
  expect(slept).toBe(0);
});

test('a live process shows pid 4242, the command, and the start', async () => {
  await withoutMockServer(openLivePage);
  expect(text('run-detail.process.4242.pid')).toBe('4242');
  expect(text('run-detail.process.4242.command')).toBe('agent --mode ask');
  expect(text('run-detail.process.4242.start')).toBe('2026-12-01T00:00:00.000Z');
  expect(text('run-detail.process.4242.step')).toBe('build');
});

test('after killRun the pid 4242 line is gone and the status is killed', async () => {
  const sb = home();
  const deps = createFakeDeps({ start: Date.parse('2026-12-01T00:00:00.000Z') });
  const log = track(openEventLog({ env: sb.env, deps }));
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  seedLive(log);
  await killRun({
    env: sb.env,
    deps,
    log,
    reader,
    runId: RUN_ID,
    spawner: goneSpawner,
    processTable: createFakeProcessTable(),
    graceMs: 50,
  });
  log.close();
  reader.close();
  await withoutMockServer(async () => {
    const port = await start(createFakeProcessTable(), deps);
    await show(port);
  });
  expect(screen.queryByTestId('run-detail.process.4242')).toBeNull();
  expect(screen.queryByText('4242')).toBeNull();
  expect(screen.queryByText('agent --mode ask')).toBeNull();
  expect(text('run-detail.header.status')).toBe('killed');
});

test('the live run has no kill control', async () => {
  await withoutMockServer(openLivePage);
  const names = [
    ...screen.getAllByRole('button').map((node) => node.textContent ?? ''),
    ...screen.getAllByRole('link').map((node) => node.textContent ?? ''),
  ];
  expect(names.some((name) => /kill/i.test(name))).toBe(false);
  expect(screen.queryByRole('button', { name: /kill/i })).toBeNull();
  expect(screen.queryByRole('link', { name: /kill/i })).toBeNull();
});

test('follow newest puts event 12 first on the live screen', async () => {
  usePollClock();
  const poll = installLive();
  renderLive();
  await advance(0);
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  const follow = screen.getByTestId('run-detail.log.follow');
  if (!(follow instanceof HTMLInputElement)) throw new Error('follow is not a checkbox');
  expect(follow.checked).toBe(true);
  poll.arm();
  await advance(1000);
  await advance(0);
  expect(eventRowIds()).toEqual(['12', '6', '5', '4']);
});
