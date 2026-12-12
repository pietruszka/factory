// @vitest-environment jsdom
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { server } from '../support/msw';
import { text } from '../support/text';
import { routes } from '../../ui/routes';

const DASH = '\u2013';

const SERVER = {
  host: '127.0.0.1',
  port: 4317,
  factory_version: '0.1.0',
  db_schema_version: 1,
  poll_interval_ms: 1000,
};

const EMPTY_TOTALS = {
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

const STEP_ROW = {
  step: 'build',
  attempt: 1,
  role: 'builder',
  model: null,
  purpose: null,
  exit_reason: null,
  status: 'done',
  started_at: '2026-12-01T00:01:00.000Z',
  ended_at: '2026-12-01T00:02:00.000Z',
  usage: EMPTY_TOTALS,
};

const STEP_BODY = {
  schema_version: 1,
  step: {
    prompt: 'Write the list view.',
    diff: null,
    plan: [],
    review: [],
    gaps: [],
  },
};

const FAILURES = [
  '200 HTML',
  '500',
  '404 Not found',
  'network error',
  'wrong JSON shape',
] as const;

type Failure = (typeof FAILURES)[number];

let releaseServer: (() => void) | undefined;

afterEach(() => {
  cleanup();
  releaseServer?.();
  releaseServer = undefined;
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
});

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

function open(path: string): void {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

async function see(id: string): Promise<string> {
  await screen.findByTestId(id);
  return text(id);
}

function pageHasLoading(): boolean {
  return (document.body.textContent ?? '').includes('Loading');
}

function failure(kind: Failure): Response {
  if (kind === '200 HTML') {
    return new HttpResponse('<!doctype html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  }
  if (kind === '500') return new HttpResponse(null, { status: 500 });
  if (kind === '404 Not found') {
    return new HttpResponse('Not found', {
      status: 404,
      headers: { 'content-type': 'text/plain' },
    });
  }
  if (kind === 'network error') return HttpResponse.error();
  return HttpResponse.json({ schema_version: 1 });
}

function eventsOk(): Response {
  return HttpResponse.json({ schema_version: 1, events: [] });
}

function listBody() {
  return {
    runs: [{
      run_id: 'run-1',
      repo: null,
      tier: null,
      ticket: 'FE-123',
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
      lanes: {
        router: 'pending',
        planner: 'pending',
        builder: 'pending',
        gates: 'pending',
        verifiers: 'pending',
        reviewer: 'pending',
      },
    }],
    active: { count: 0 },
    week: { count: 0, cost: DASH },
  };
}

function runResponse(status: 'passed' | 'building') {
  return {
    schema_version: 1,
    run: {
      run_id: 'run-1',
      ticket: 'FE-123',
      repo: 'example-frontend',
      flow: 'A',
      status,
      tier: null,
      base_commit: 'abc1234',
      config_hash: '0123456789abcdef',
      summary: null,
      started_at: '2026-12-01T00:00:00.000Z',
      ended_at: status === 'passed' ? '2026-12-01T00:01:00.000Z' : null,
      duration: '1m 0s',
      approval_wait: null,
      approval_from: null,
      approved_line: null,
      approval_ended_at: null,
      pr: null,
      fix_loops: { count: 0, cap: 2 },
      totals: EMPTY_TOTALS,
      steps: [STEP_ROW],
      marks: [],
      approvals: [],
      gaps: [],
    },
  };
}

function scripted(make: readonly (() => Response)[]): { take: () => Response; calls: () => number } {
  let index = 0;
  let calls = 0;
  return {
    take() {
      calls += 1;
      const makeOne = make[Math.min(index, make.length - 1)];
      index += 1;
      if (makeOne === undefined) throw new Error('missing response');
      return makeOne();
    },
    calls: () => calls,
  };
}

function listen(handlers: {
  list?: () => Response;
  run?: () => Response;
  events?: () => Response;
  step?: () => Response;
  holdServer?: boolean;
}): void {
  const used = [
    http.get('/api/server', () => {
      if (handlers.holdServer === true) {
        return new Promise<Response>((resolve) => {
          releaseServer = () => {
            resolve(HttpResponse.json({ schema_version: 1, server: SERVER }));
          };
        });
      }
      return HttpResponse.json({ schema_version: 1, server: SERVER });
    }),
  ];
  if (handlers.events !== undefined) used.push(http.get('/api/runs/:runId/events', handlers.events));
  if (handlers.step !== undefined) used.push(http.get('/api/runs/:runId/steps/:step/:attempt', handlers.step));
  if (handlers.run !== undefined) used.push(http.get('/api/runs/:runId', handlers.run));
  if (handlers.list !== undefined) used.push(http.get('/api/list', handlers.list));
  server.use(...used);
}

test.each(FAILURES)('a step page shows could not load step when the step answer is %s', async (kind) => {
  listen({
    run: () => HttpResponse.json(runResponse('passed')),
    step: () => failure(kind),
  });
  open('/runs/run-1/steps/build/1');
  expect(await see('step-detail.error')).toBe('could not load step');
  expect(pageHasLoading()).toBe(false);
  expect(screen.queryByTestId('step-detail.prompt.body')).toBeNull();
});

test('a step page shows could not load run when the run route answers HTML', async () => {
  listen({
    run: () => failure('200 HTML'),
    step: () => HttpResponse.json(STEP_BODY),
  });
  open('/runs/run-1/steps/build/1');
  expect(await see('step-detail.error')).toBe('could not load run');
  expect(pageHasLoading()).toBe(false);
});

test('a short step url shows could not load run when the run route answers HTML', async () => {
  listen({ run: () => failure('200 HTML') });
  open('/runs/run-1/steps/build');
  expect(await see('step-detail.error')).toBe('could not load run');
  expect(pageHasLoading()).toBe(false);
});

test.each(FAILURES)('a run page shows could not load run when the run answer is %s', async (kind) => {
  listen({
    run: () => failure(kind),
    events: () => eventsOk(),
  });
  open('/runs/run-1');
  expect(await see('run-detail.error')).toBe('could not load run');
  expect(pageHasLoading()).toBe(false);
});

test('a run page shows could not load events when the events route answers HTML', async () => {
  listen({
    run: () => HttpResponse.json(runResponse('passed')),
    events: () => failure('200 HTML'),
  });
  open('/runs/run-1/events');
  expect(await see('run-detail.events.error')).toBe('could not load events');
  expect(text('run-detail.header.title')).toBe('FE-123');
  expect(screen.queryByTestId('run-detail.steps.heading')).toBeNull();
  expect(screen.queryByTestId('run-detail.log.count')).toBeNull();
  expect(pageHasLoading()).toBe(false);
});

test.each(FAILURES)('a run list shows could not load runs and then the list when the first list answer is %s', async (kind) => {
  usePollClock();
  const list = scripted([() => failure(kind), () => HttpResponse.json(listBody())]);
  listen({ list: () => list.take() });
  open('/runs');
  await advance(0);
  expect(text('run-list.error')).toBe('could not load runs');
  expect(pageHasLoading()).toBe(false);
  await advance(1000);
  expect(screen.queryByTestId('run-list.error')).toBeNull();
  expect(text('run-list.card.FE-123.title')).toBe('FE-123');
  expect(list.calls()).toBe(2);
});

test('a failed list shows could not load runs while GET /api/server is still pending', async () => {
  listen({ list: () => failure('200 HTML'), holdServer: true });
  open('/runs');
  expect(await see('run-list.error')).toBe('could not load runs');
  expect(pageHasLoading()).toBe(false);
});

test('a building run shows could not load step and then the step', async () => {
  usePollClock();
  const step = scripted([() => failure('200 HTML'), () => HttpResponse.json(STEP_BODY)]);
  listen({
    run: () => HttpResponse.json(runResponse('building')),
    step: () => step.take(),
  });
  open('/runs/run-1/steps/build/1');
  await advance(0);
  expect(text('step-detail.error')).toBe('could not load step');
  await advance(1000);
  expect(screen.queryByTestId('step-detail.error')).toBeNull();
  expect(text('step-detail.prompt.body')).toBe('Write the list view.');
  expect(step.calls()).toBe(2);
});

test('a failed step poll keeps the step', async () => {
  usePollClock();
  const step = scripted([() => HttpResponse.json(STEP_BODY), () => failure('500')]);
  listen({
    run: () => HttpResponse.json(runResponse('building')),
    step: () => step.take(),
  });
  open('/runs/run-1/steps/build/1');
  await advance(0);
  expect(text('step-detail.prompt.body')).toBe('Write the list view.');
  expect(screen.queryByTestId('step-detail.error')).toBeNull();
  await advance(1000);
  expect(text('step-detail.prompt.body')).toBe('Write the list view.');
  expect(screen.queryByTestId('step-detail.error')).toBeNull();
  expect(step.calls()).toBe(2);
});

test('a failed run poll keeps the run', async () => {
  usePollClock();
  const run = scripted([() => HttpResponse.json(runResponse('building')), () => failure('500')]);
  listen({
    run: () => run.take(),
    events: () => eventsOk(),
  });
  open('/runs/run-1');
  await advance(0);
  await advance(1000);
  expect(text('run-detail.header.title')).toBe('FE-123');
  expect(screen.queryByTestId('run-detail.error')).toBeNull();
});

test('a failed events poll keeps the event log', async () => {
  usePollClock();
  const events = scripted([() => eventsOk(), () => failure('500')]);
  listen({
    run: () => HttpResponse.json(runResponse('building')),
    events: () => events.take(),
  });
  open('/runs/run-1/events');
  await advance(0);
  await advance(1000);
  expect(text('run-detail.log.count')).toBe('0 events \u00b7 newest first');
  expect(screen.queryByTestId('run-detail.events.error')).toBeNull();
});
