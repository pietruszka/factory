// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { click } from '../support/click';
import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const AT = '2026-12-18T00:00:00.000Z';
const RECORDS = [
  { kind: 'stdout', line: '{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}', at: AT },
  { kind: 'stdout', line: '{"type":"tool_call","subtype":"completed","call_id":"c1","tool_call":{"readToolCall":{"args":{"path":"a.ts"}}}}', at: AT },
];

const stepRow = (step: string, attempt: number, status: 'done' | 'running') => ({
  step,
  attempt,
  role: 'builder',
  model: null,
  purpose: null,
  exit_reason: null,
  status,
  started_at: AT,
  ended_at: status === 'running' ? null : AT,
  usage: EMPTY_TOTALS,
});

let steps: ReturnType<typeof stepRow>[] = [];

beforeEach(() => {
  steps = [stepRow('write_tests', 1, 'done'), stepRow('build', 1, 'done'), stepRow('build', 2, 'running')];
  // jsdom has no layout. The end of the log is below the window, so a scroll event is the reader scrolling up.
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, window.innerHeight + 121, 0, 0));
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: { ...DEFAULT_SERVER, poll_interval_ms: 20 } })),
    http.get('/api/runs/:runId/steps/:step/:attempt/conversation', () => HttpResponse.json({
      schema_version: 1,
      conversation: { stem: 'build', live: false, secrets: 0, empty_reason: null, prompt_path: 'prompts/build.md', prompt_bytes: null, records: RECORDS },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt/screenshots', () => HttpResponse.json({ schema_version: 1, screenshots: null })),
    http.get('/api/runs/:runId/steps/:step/:attempt', () => HttpResponse.json({
      schema_version: 1,
      step: { prompt: 'Write the list view.', diff: null, plan: [], review: [], gaps: [] },
    })),
    http.get('/api/runs/:runId', () => HttpResponse.json({ schema_version: 1, run: { ...runDetailBody().run, status: 'building', steps } })),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

async function filterAndPause(): Promise<void> {
  await see('step-detail.conversation.live');
  click('step-detail.conversation.filters.tools');
  fireEvent.scroll(window);
  expect(text('step-detail.conversation.paused')).toBe('auto-scroll paused');
  expect(screen.queryByText('hello')).toBeNull();
}

async function expectFresh(): Promise<void> {
  expect(await screen.findByText('hello')).toBeTruthy();
  expect(screen.getByTestId('step-detail.conversation.filters.all').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByTestId('step-detail.conversation.paused')).toBeNull();
}

test.each(['build/1', 'write_tests/1'])('the filter and the pause of a running attempt do not reach %s, which is already cached', async (other) => {
  const router = openAt(`/runs/run-1/steps/${other}?tab=conversation`);
  expect(await screen.findByText('hello')).toBeTruthy();
  await act(() => router.navigate('/runs/run-1/steps/build/2?tab=conversation'));
  await filterAndPause();

  await act(() => router.navigate(`/runs/run-1/steps/${other}?tab=conversation`));

  await waitFor(() => expect(screen.queryByTestId('step-detail.conversation.live')).toBeNull());
  await expectFresh();
});

test('the address without an attempt starts fresh when a new attempt begins', async () => {
  openAt('/runs/run-1/steps/build?tab=conversation');
  await filterAndPause();

  steps = [...steps.slice(0, 2), stepRow('build', 2, 'done'), stepRow('build', 3, 'running')];

  await expectFresh();
});

test('a switch of tab keeps the pause', async () => {
  openAt('/runs/run-1/steps/build/2?tab=conversation');
  await filterAndPause();

  click('step-detail.tabs.overview');
  await see('step-detail.prompt.body');
  click('step-detail.tabs.conversation');

  expect(await see('step-detail.conversation.paused')).toBe('auto-scroll paused');
});
