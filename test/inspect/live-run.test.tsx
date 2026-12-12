// @vitest-environment jsdom
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { mockRunList, server } from '../support/msw';
import { text } from '../support/text';
import { routes } from '../../ui/routes';

const DASH = '\u2013';
const STARTED = '2026-12-01T00:00:00.000Z';
const RUN = '/runs/run-148';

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

let advanced = 0;
let slept = 0;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
  advanced = 0;
  slept = 0;
});

function usePollClock(): void {
  // clearInterval has to be fake too, or a stopped poll keeps the interval that was already scheduled.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  notifyManager.setScheduler((callback) => {
    act(() => {
      callback();
    });
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    if (ms > 0) {
      advanced += ms;
      vi.advanceTimersByTime(ms);
    }
    await vi.advanceTimersByTimeAsync(0);
  });
}

function sleep(ms: number): void {
  slept += ms;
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
    started_at: STARTED,
    status: null,
    input_tokens: null,
    output_tokens: null,
    cost: DASH,
    payload: null,
  };
}

function detail(status: 'building' | 'passed' | 'killed') {
  const open = status === 'building';
  return {
    schema_version: 1,
    run: {
      run_id: 'run-148',
      ticket: 'FE-148',
      repo: 'example-frontend',
      flow: 'A',
      status,
      tier: 'T1',
      base_commit: 'abc1234',
      config_hash: '0123456789abcdef',
      summary: null,
      started_at: STARTED,
      ended_at: open ? null : STARTED,
      duration: open ? '9m 12s' : '1m 0s',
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
      processes: [{
        pid: 4242,
        command: 'agent --mode ask',
        step: 'build',
        started_at: STARTED,
        ended_at: open ? null : '2026-12-01T00:00:01.000Z',
      }],
    },
  };
}

function install() {
  let status: 'building' | 'passed' | 'killed' = 'building';
  let armed = false;
  let eventRequests = 0;
  let last = '';
  const list = mockRunList([{ schema_version: 1, runs: [], active: { count: 0 }, week: { count: 0, cost: DASH } }]);
  server.use(
    http.get('/api/runs/:runId/events', ({ request }) => {
      eventRequests += 1;
      const url = new URL(request.url);
      last = `${url.pathname}${url.search}`;
      const since = url.searchParams.get('since');
      const events = armed && since === '6' ? [logEvent(12)] : since === null ? [logEvent(4), logEvent(5), logEvent(6)] : [];
      return HttpResponse.json({ schema_version: 1, events });
    }),
    http.get('/api/runs/:runId', () => HttpResponse.json(detail(status))),
  );
  return {
    arm: () => {
      armed = true;
    },
    pass: () => {
      status = 'passed';
    },
    kill: () => {
      status = 'killed';
    },
    events: () => eventRequests,
    last: () => last,
    list: () => list.requests(),
  };
}

function renderRun(path = RUN): void {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

test('a new event 12 is on the page one second after it is armed', async () => {
  usePollClock();
  const poll = install();
  poll.arm();
  renderRun(`${RUN}/events`);
  await advance(0);
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  expect(advanced).toBe(0);
  const before = poll.events();
  await advance(1000);
  expect(text('run-detail.log.row.12.type')).toBe('output');
  expect(poll.events()).toBe(before + 1);
  expect(poll.last()).toContain('since=6');
  expect(advanced).toBe(1000);
  expect(advanced).not.toBe(3000);
  expect(slept).toBe(0);
  expect(typeof sleep).toBe('function');
  expect(poll.list()).toBe(0);
});

test('a passed run makes no further events request on the tick after it is seen', async () => {
  usePollClock();
  const poll = install();
  poll.arm();
  renderRun(`${RUN}/events`);
  await advance(0);
  await advance(1000);
  expect(text('run-detail.log.row.12.type')).toBe('output');
  poll.pass();
  await advance(1000);
  expect(text('run-detail.header.status')).toBe('passed');
  const seen = poll.events();
  await advance(1000);
  expect(poll.events()).toBe(seen);
  expect(slept).toBe(0);
  expect(poll.list()).toBe(0);
});

test('a live process shows pid 4242, the command, and the start', async () => {
  const poll = install();
  renderRun();
  await screen.findByTestId('run-detail.process.4242.pid');
  expect(text('run-detail.process.4242.pid')).toBe('4242');
  expect(text('run-detail.process.4242.command')).toBe('agent --mode ask');
  expect(text('run-detail.process.4242.start')).toBe(STARTED);
  expect(text('run-detail.process.4242.step')).toBe('build');
  expect(poll.list()).toBe(0);
});

test('after the killed run is fetched the pid 4242 line is gone and the status is killed', async () => {
  usePollClock();
  const poll = install();
  renderRun();
  await advance(0);
  expect(text('run-detail.process.4242.pid')).toBe('4242');
  // The next detail body is the run killRun leaves: status killed, and the process row has ended_at.
  poll.kill();
  await advance(1000);
  expect(screen.queryByTestId('run-detail.process.4242')).toBeNull();
  expect(screen.queryByText('4242')).toBeNull();
  expect(screen.queryByText('agent --mode ask')).toBeNull();
  expect(text('run-detail.header.status')).toBe('killed');
  expect(poll.list()).toBe(0);
});

test('the live run has no kill control', async () => {
  install();
  renderRun();
  await screen.findByTestId('run-detail.header.status');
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
  const poll = install();
  poll.arm();
  renderRun(`${RUN}/events`);
  await advance(0);
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  const follow = screen.getByTestId('run-detail.log.follow');
  if (!(follow instanceof HTMLInputElement)) throw new Error('follow is not a checkbox');
  expect(follow.checked).toBe(true);
  await advance(1000);
  expect(eventRowIds()).toEqual(['12', '6', '5', '4']);
  expect(poll.list()).toBe(0);
});
