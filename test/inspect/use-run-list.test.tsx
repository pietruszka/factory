// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';

import { useRunList } from '../../ui/hooks/use-run-list';
import { Providers } from '../../ui/routes';
import { server } from '../support/msw';

const body = {
  schema_version: 1,
  runs: [{
    ticket: 'FE-101',
    flow: 'A',
    status: 'passed',
    summary: null,
    cost: '\u2013',
    duration: '30s',
    tokens: '\u2013',
    step: null,
    next: null,
    last_event_at: '2026-03-08T00:00:00.000Z',
  }],
  active: { count: 0 },
  week: { count: 0, cost: '\u2013' },
};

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
