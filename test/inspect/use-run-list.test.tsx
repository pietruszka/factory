// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test } from 'vitest';

import { useRunList } from '../../ui/hooks/use-run-list';
import { Providers } from '../../ui/routes';
import { server } from '../support/msw';

const body = {
  schema_version: 1,
  runs: [{
    run_id: 'run-1',
    repo: null,
    tier: null,
    ticket: 'FE-101',
    flow: 'A',
    status: 'passed',
    summary: null,
    cost: '\u2013',
    duration: '30s',
    tokens: '\u2013',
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
  week: { count: 0, cost: '\u2013' },
};

beforeEach(() => {
  server.use(http.get('/api/server', () => HttpResponse.json({
    schema_version: 1,
    server: {
      host: '127.0.0.1',
      port: 4317,
      factory_version: '0.1.0',
      db_schema_version: 1,
      poll_interval_ms: 1000,
    },
  })));
});

test('useRunList returns runs from GET /api/list', async () => {
  server.use(http.get('/api/list', () => HttpResponse.json(body)));
  const { result } = renderHook(() => useRunList(), { wrapper: Providers });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.runs[0]?.status).toBe('passed');
  expect(result.current.data?.runs[0]?.ticket).toBe('FE-101');
});

test('useRunList fails when status is not a run status', async () => {
  server.use(http.get('/api/list', () => HttpResponse.json({
    ...body,
    runs: [{ ...body.runs[0], status: 'nope' }],
  })));
  const { result } = renderHook(() => useRunList(), { wrapper: Providers });
  await waitFor(() => expect(result.current.isError).toBe(true));
});

test('useRunList fails when the list response is not ok', async () => {
  server.use(http.get('/api/list', () => new HttpResponse(null, { status: 500 })));
  const { result } = renderHook(() => useRunList(), { wrapper: Providers });
  await waitFor(() => expect(result.current.isError).toBe(true));
});
