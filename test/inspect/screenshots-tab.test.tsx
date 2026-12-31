// @vitest-environment jsdom
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test, vi } from 'vitest';

import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { click } from '../support/click';
import { see, text } from '../support/text';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
});

const AT = '2026-03-01T11:18:52.000Z';

function shot(n: number, attempt = '1') {
  const file = `${String(n).padStart(2, '0')}.png`;
  return {
    file,
    sequence: n,
    at: AT,
    bytes: 68,
    width: 1,
    height: 1,
    url: `/api/runs/run_0001/steps/build/${attempt}/screenshots/${file}`,
  };
}

function shotsBody(count: number, state: 'ok' | 'running' | 'empty' = 'ok', attempt = '1', extra: Record<string, unknown> = {}) {
  const stem = attempt === '1' ? 'build' : `build-${attempt}`;
  return {
    schema_version: 1,
    screenshots: {
      stem,
      state,
      dir: `evidence/screenshots/${stem}`,
      shots: Array.from({ length: count }, (_, index) => shot(index + 1, attempt)),
      ...extra,
    },
  };
}

function runWith(steps: { step: string; attempt: number; status: string }[]) {
  return {
    schema_version: 1,
    run: {
      ...runDetailBody().run,
      run_id: 'run_0001',
      steps: steps.map((row) => ({
        step: row.step,
        attempt: row.attempt,
        role: 'builder',
        model: null,
        purpose: null,
        exit_reason: null,
        status: row.status,
        started_at: AT,
        ended_at: row.status === 'running' ? null : AT,
        usage: EMPTY_TOTALS,
      })),
    },
  };
}

function stub(options: {
  screenshots: (attempt: string) => Record<string, unknown>;
  outputs?: { state: 'running' | 'stopped' | 'no_changes' | null; exit_reason?: string | null };
  steps?: { step: string; attempt: number; status: string }[];
  conversationEmpty?: 'missing' | null;
  onScreenshots?: () => void;
}): void {
  const steps = options.steps ?? [{ step: 'build', attempt: 1, status: 'done' }];
  server.use(
    http.get('/api/server', () => HttpResponse.json({
      schema_version: 1,
      server: { host: '127.0.0.1', port: 4317, factory_version: '0.1.0', db_schema_version: 1, poll_interval_ms: 1000 },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt/conversation', () => HttpResponse.json({
      schema_version: 1,
      conversation: {
        stem: 'build',
        live: false,
        secrets: 0,
        empty_reason: options.conversationEmpty ?? null,
        prompt_path: 'prompts/build.md',
        prompt_bytes: 12,
        records: [],
      },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt/screenshots', ({ params }) => {
      options.onScreenshots?.();
      const attempt = String(params.attempt);
      return HttpResponse.json(options.screenshots(attempt) as Record<string, unknown>);
    }),
    http.get('/api/runs/:runId/steps/:step/:attempt', () => HttpResponse.json({
      schema_version: 1,
      step: {
        prompt: 'Write the list view.',
        diff: null,
        plan: [],
        review: [],
        gaps: [],
        outputs: {
          state: options.outputs?.state ?? null,
          run_status: 'passed',
          exit_reason: options.outputs?.exit_reason ?? null,
          next_command: null,
          pending: [],
        },
      },
    })),
    http.get('/api/runs/:runId', () => HttpResponse.json(runWith(steps))),
  );
}

function usePollClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  notifyManager.setScheduler((callback) => {
    act(() => {
      callback();
    });
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    if (ms > 0) vi.advanceTimersByTime(ms);
    await vi.advanceTimersByTimeAsync(0);
  });
}

test('a build overview strip shows the last three shots and view all opens the gallery in order', async () => {
  stub({ screenshots: () => shotsBody(5) });
  const router = openAt('/runs/run_0001/steps/build/1');

  expect(await see('step-detail.screenshots.shot.03.png')).toBe('03.png');
  expect(text('step-detail.screenshots.shot.04.png')).toBe('04.png');
  expect(text('step-detail.screenshots.shot.05.png')).toBe('05.png');
  expect(screen.queryByTestId('step-detail.screenshots.shot.01.png')).toBeNull();
  expect(text('step-detail.screenshots.view-all')).toBe('View all 5 \u2192');

  click('step-detail.screenshots.view-all');

  expect(router.state.location.search).toBe('?tab=screenshots');
  expect(screen.getByText(/order 01 \u2192 05/)).toBeTruthy();
  const first = screen.getByTestId('step-detail.screenshots.shot.01.png');
  const last = screen.getByTestId('step-detail.screenshots.shot.05.png');
  expect(first.textContent).toBe('01.png');
  expect(last.textContent).toBe('05.png');
  expect(first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
});

test('clicking a shot opens the viewer, and next, prev, escape and fit stay on the screenshots tab', async () => {
  stub({ screenshots: () => shotsBody(5) });
  const router = openAt('/runs/run_0001/steps/build/1');
  await see('step-detail.screenshots.shot.03.png');

  click('step-detail.screenshots.shot.03.png');

  expect(await see('step-detail.screenshots.viewer.file')).toBe('evidence/screenshots/build/03.png');
  expect(screen.getByTestId('step-detail.screenshots.viewer.fit').getAttribute('aria-pressed')).toBe('true');
  click('step-detail.screenshots.viewer.actual');
  expect(screen.getByTestId('step-detail.screenshots.viewer.actual').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('step-detail.screenshots.viewer.fit').getAttribute('aria-pressed')).toBe('false');

  click('step-detail.screenshots.viewer.next');
  expect(router.state.location.search).toBe('?tab=screenshots&shot=04.png');
  click('step-detail.screenshots.viewer.prev');
  expect(router.state.location.search).toBe('?tab=screenshots&shot=03.png');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(router.state.location.search).toBe('?tab=screenshots');
  expect(screen.queryByTestId('step-detail.screenshots.viewer')).toBeNull();
});

test.each(['build', 'p1-build'])('the attempt chip of %s keeps the step and the screenshots tab', async (step) => {
  stub({
    steps: [
      { step, attempt: 1, status: 'done' },
      { step, attempt: 2, status: 'done' },
    ],
    screenshots: (attempt) => shotsBody(attempt === '1' ? 2 : 5, 'ok', attempt),
  });
  const router = openAt(`/runs/run_0001/steps/${step}/2?tab=screenshots`);

  // The chip is drawn before the count of the other attempt has loaded.
  await waitFor(() => expect(text('step-detail.screenshots.attempt.1')).toBe('attempt 1 \u00b7 2'));
  click('step-detail.screenshots.attempt.1');

  expect(router.state.location.pathname).toBe(`/runs/run_0001/steps/${step}/1`);
  expect(router.state.location.search).toBe('?tab=screenshots');
});

test('a running build names the next png, then the one after it arrives', async () => {
  usePollClock();
  let count = 3;
  stub({
    steps: [{ step: 'build', attempt: 1, status: 'running' }],
    outputs: { state: 'running' },
    screenshots: () => shotsBody(count, 'running'),
  });
  openAt('/runs/run_0001/steps/build/1?tab=screenshots');
  await advance(0);

  expect(text('step-detail.screenshots.pending')).toBe('waiting for 04.png');
  expect(screen.getByText('next capture \u00b7 pending')).toBeTruthy();
  count = 4;
  await advance(1000);
  expect(text('step-detail.screenshots.pending')).toBe('waiting for 05.png');
});

test('a stopped build trail keeps the saved shots and one uncaptured slot', async () => {
  stub({
    outputs: { state: 'stopped', exit_reason: 'timeout' },
    screenshots: () => shotsBody(3),
  });
  openAt('/runs/run_0001/steps/build/1?tab=screenshots');

  expect(await see('step-detail.screenshots.stopped')).toBe('STOPPED \u00b7 PARTIAL SCREENSHOT TRAIL');
  expect(screen.getByText(/3 kept up to the stop/)).toBeTruthy();
  expect(text('step-detail.screenshots.pending')).toBe('stopped before capture');
  expect(screen.getByText('04.png \u00b7 not captured')).toBeTruthy();
  expect(screen.queryByText('04.png')).toBeNull();
});

test('an empty build step has no strip and the conversation link leaves the tab', async () => {
  stub({ screenshots: () => shotsBody(0, 'empty') });
  const router = openAt('/runs/run_0001/steps/build/1?tab=screenshots');

  expect(await see('step-detail.screenshots.empty')).toBe('No screenshots saved for this step');
  expect(screen.getByText('\u2205')).toBeTruthy();
  expect(text('step-detail.screenshots.empty.conversation')).toBe('runs/run_0001/conversations/build.ndjson \u2192 Conversation');
  expect(screen.getByText(/did not use the browser/)).toBeTruthy();
  expect(screen.queryByTestId('step-detail.screenshots.strip')).toBeNull();
  expect(screen.queryByTestId('step-detail.tabs.screenshots.count')).toBeNull();

  click('step-detail.screenshots.empty.conversation');
  expect(router.state.location.search).toBe('?tab=conversation');
});

test('a plan step has no screenshots tab and a screenshots address falls back to overview', async () => {
  let calls = 0;
  stub({
    steps: [{ step: 'plan', attempt: 1, status: 'done' }],
    screenshots: () => shotsBody(1),
    onScreenshots: () => {
      calls += 1;
    },
  });
  const router = openAt('/runs/run_0001/steps/plan/1?tab=screenshots');

  expect(await see('step-detail.prompt.body')).toBe('Write the list view.');
  expect(screen.queryByTestId('step-detail.tabs.screenshots')).toBeNull();
  expect(screen.queryByTestId('step-detail.screenshots.strip')).toBeNull();
  await waitFor(() => expect(router.state.location.search).toBe(''));
  expect(calls).toBe(0);

  cleanup();
  const again = openAt('/runs/run_0001/steps/plan/1?tab=screenshots&shot=01.png');
  expect(await see('step-detail.prompt.body')).toBe('Write the list view.');
  expect(screen.queryByTestId('step-detail.tabs.screenshots')).toBeNull();
  await waitFor(() => expect(again.state.location.search).toBe(''));
  expect(calls).toBe(0);
});

test('back goes from the open shot to the gallery and then to Overview', async () => {
  stub({ screenshots: () => shotsBody(5) });
  const router = openAt('/runs/run_0001/steps/build/1');
  await see('step-detail.screenshots.view-all');
  click('step-detail.screenshots.view-all');
  click('step-detail.screenshots.shot.02.png');
  expect(await see('step-detail.screenshots.viewer.file')).toBe('evidence/screenshots/build/02.png');

  await act(() => router.navigate(-1));
  expect(router.state.location.search).toBe('?tab=screenshots');
  expect(screen.queryByTestId('step-detail.screenshots.viewer')).toBeNull();
  expect(text('step-detail.screenshots.shot.02.png')).toBe('02.png');

  await act(() => router.navigate(-1));
  expect(router.state.location.search).toBe('');
  expect(text('step-detail.prompt.body')).toBe('Write the list view.');
});
