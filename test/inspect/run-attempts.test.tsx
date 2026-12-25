// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see } from '../support/text';

const DOT = '\u00b7';

afterEach(() => {
  cleanup();
});

function step(fields: {
  step: string;
  attempt: number;
  role: string;
  status: string;
  exit_reason: string | null;
  started_at: string;
  ended_at: string;
}) {
  return { ...fields, model: null, purpose: null, usage: EMPTY_TOTALS };
}

function install(steps: ReturnType<typeof step>[]): void {
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: DEFAULT_SERVER })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId', () => HttpResponse.json({
      schema_version: 1,
      run: {
        ...runDetailBody().run,
        run_id: 'run_0001',
        ticket: 'FE-123',
        repo: 'example-frontend',
        steps,
      },
    })),
  );
}

test('a retried review-1 is labelled attempt 2 and review-2 stays its own step', async () => {
  install([
    step({
      step: 'review-1',
      attempt: 1,
      role: 'reviewer',
      status: 'failed',
      exit_reason: 'malformed',
      started_at: '2026-12-01T00:10:00.000Z',
      ended_at: '2026-12-01T00:11:00.000Z',
    }),
    step({
      step: 'review-1',
      attempt: 2,
      role: 'reviewer',
      status: 'done',
      exit_reason: 'ok',
      started_at: '2026-12-01T00:11:10.000Z',
      ended_at: '2026-12-01T00:12:00.000Z',
    }),
    step({
      step: 'review-2',
      attempt: 1,
      role: 'reviewer',
      status: 'done',
      exit_reason: 'ok',
      started_at: '2026-12-01T00:13:00.000Z',
      ended_at: '2026-12-01T00:14:00.000Z',
    }),
  ]);
  openAt('/runs/run_0001');
  expect(await see('run-detail.steps.review-1-1.label')).toBe('review-1');
  expect(await see('run-detail.steps.review-1-1.exit')).toBe('malformed output, retried');
  expect(await see('run-detail.steps.review-1-2.label')).toBe(`review-1 ${DOT} attempt 2`);
  expect(screen.queryByTestId('run-detail.steps.review-1-2.exit')).toBeNull();
  expect(await see('run-detail.steps.review-2-1.label')).toBe('review-2');
  expect(screen.queryByTestId('run-detail.steps.review-2-1.exit')).toBeNull();
  expect(await see('run-detail.timeline.bar.review-1-1.step')).toBe('review-1');
  expect(await see('run-detail.timeline.bar.review-1-2.step')).toBe(`review-1 ${DOT} attempt 2`);
  expect(await see('run-detail.timeline.bar.review-2-1.step')).toBe('review-2');
});

test('a timeout with a later attempt does not say retried', async () => {
  install([
    step({
      step: 'build',
      attempt: 1,
      role: 'builder',
      status: 'failed',
      exit_reason: 'timeout',
      started_at: '2026-12-01T00:08:00.000Z',
      ended_at: '2026-12-01T00:09:00.000Z',
    }),
    step({
      step: 'build',
      attempt: 2,
      role: 'builder',
      status: 'done',
      exit_reason: 'ok',
      started_at: '2026-12-01T00:10:00.000Z',
      ended_at: '2026-12-01T00:11:00.000Z',
    }),
  ]);
  openAt('/runs/run_0001');
  expect(await see('run-detail.steps.build-1.exit')).toBe('timeout');
  expect(await see('run-detail.steps.build-2.label')).toBe(`build ${DOT} attempt 2`);
  expect(screen.queryByTestId('run-detail.steps.build-2.exit')).toBeNull();
});
