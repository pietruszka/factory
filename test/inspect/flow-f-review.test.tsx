// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test, vi } from 'vitest';

import { runDetailBody } from '../support/inspect-fixtures';
import { server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { click } from '../support/click';
import { see, text } from '../support/text';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DRAFT = [
  '# Review draft: https://github.com/example-org/example-frontend/pull/42',
  '',
  '- Ticket: FE-123',
  '',
  '## Findings',
  '',
  '- [blocking] src/list.ts:42 First.',
  '',
].join('\n');

const FROM_JSON = {
  url: 'https://github.com/example-org/example-frontend/pull/42',
  ticket: 'FE-123',
  headSha: '9c4e21a',
  outcome: 'changes_requested',
  problems: [],
  criteria: [{ ac: 1, text: 'Filter survives reload', met: true, evidence: 'src/url.ts:24', evidenceFound: true }],
  gates: [{ gate: 'lint', ok: true, note: 'npm run lint' }],
  findings: [
    { severity: 'blocking', file: 'src/list.ts', line: 42, text: 'First.', decision: 'low_confidence' },
    { severity: 'minor', file: 'src/list.ts', line: 9, text: 'Dropped one.', decision: 'drop' },
  ],
};

function review(over: Record<string, unknown> = {}) {
  return { text: DRAFT, draft: FROM_JSON, verdict: 'changes_requested', ticket: 'FE-123', pr_number: 42, pr_url: null, dropped: 1, filtered: true, ...over };
}

function serveRun(over: Record<string, unknown>) {
  server.use(http.get('*/api/runs/:id', () => HttpResponse.json(runDetailBody(over))));
}

function tabs(): string[] {
  return screen.getAllByRole('link')
    .filter((link) => link.getAttribute('data-testid')?.startsWith('run-detail.tabs.') === true)
    .map((link) => link.textContent ?? '');
}

test('the Review tab renders review.md, shows it unchanged as raw, and copies it', async () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  serveRun({ flow: 'F', review: review() });
  openAt('/runs/run-1/review');

  const body = await see('run-detail.review.body');
  expect(body).toContain('ac-1: met (src/url.ts:24) Filter survives reload');
  expect(body).toContain('lint: passed (npm run lint)');
  expect(body).toContain('[blocking] (low confidence) src/list.ts:42 First.');
  expect(body).not.toContain('Dropped one.');
  expect(tabs()).toEqual(['Timeline', 'Gates & verifiers', 'Review', 'Event log', 'Flow']);
  expect(text('run-detail.header.verdict')).toBe('request changes');
  expect(screen.getByTestId('run-detail.review.dropped').getAttribute('href')).toBe('/runs/run-1/steps/filter-1');
  expect(screen.queryByRole('button', { name: /post|approve|edit/i })).toBeNull();

  click('run-detail.review.copy');
  expect(writeText).toHaveBeenCalledWith(DRAFT);
  click('run-detail.review.toggle.raw');
  expect(text('run-detail.review.raw')).toBe(DRAFT);
});

test('a run with no review.json renders the stored markdown', async () => {
  serveRun({ flow: 'F', review: review({ draft: null }) });
  openAt('/runs/run-1/review');
  expect(await see('run-detail.review.body')).toContain('[blocking] src/list.ts:42 First.');
});

test('the copy button returns to its label after 10 seconds', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true });
  serveRun({ flow: 'F', review: review() });
  openAt('/runs/run-1/review');
  await see('run-detail.review.copy');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // The timer starts in an effect, so let the click settle before moving the clock.
  await act(async () => click('run-detail.review.copy'));
  await act(() => vi.advanceTimersByTimeAsync(9_999));
  expect(text('run-detail.review.copy')).toBe('Copied');
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(text('run-detail.review.copy')).toBe('Copy review.md');
});

test('a missing review.md is an empty panel', async () => {
  serveRun({ flow: 'F', review: review({ text: null }) });
  openAt('/runs/run-1/review');
  expect(await see('run-detail.review.empty.why')).toContain('review.md');
});

test('drops with no filter step are counted without a link', async () => {
  serveRun({ flow: 'F', review: review({ filtered: false }) });
  openAt('/runs/run-1/review');
  expect(await see('run-detail.review.dropped')).toBe('1 finding dropped');
  expect(screen.getByTestId('run-detail.review.dropped').getAttribute('href')).toBeNull();
});

test('a run that is not flow F has no Review tab', async () => {
  serveRun({ flow: 'A' });
  openAt('/runs/run-1/review');
  await see('run-detail.tabs.timeline');
  expect(screen.queryByRole('link', { name: 'Review' })).toBeNull();
  expect(screen.queryByTestId('run-detail.review.body')).toBeNull();
});

test('the filter-1 page shows the counts, each finding and both links', async () => {
  const usage = runDetailBody().run.totals;
  serveRun({
    flow: 'F',
    review: review(),
    steps: [{ step: 'filter-1', attempt: 1, role: 'filter', model: null, purpose: null, exit_reason: 'ok', status: 'done', started_at: null, ended_at: null, usage }],
  });
  server.use(http.get('*/api/runs/:id/steps/filter-1/1', () => HttpResponse.json({
    schema_version: 1,
    step: {
      prompt: 'p', diff: null, plan: [], review: [], gaps: [],
      filter_outputs: {
        gap: null,
        findings: [
          { severity: 'blocking', file: 'src/list.ts', line: 42, text: 'First.', decision: 'keep', reason: 'Seen.' },
          { severity: 'minor', file: 'src/list.ts', line: 999, text: 'Second.', decision: 'drop', reason: 'no such line' },
        ],
      },
    },
  })));
  openAt('/runs/run-1/steps/filter-1/1');

  expect(await see('step-detail.filter.checked')).toBe('2 findings checked');
  expect(text('step-detail.filter.count.keep')).toBe('1 keep');
  expect(text('step-detail.filter.count.low_confidence')).toBe('0 low confidence');
  expect(text('step-detail.filter.count.drop')).toBe('1 drop');
  expect(text('step-detail.filter.finding.2.decision')).toBe('drop');
  expect(text('step-detail.filter.finding.2.place')).toBe('src/list.ts:999');
  expect(text('step-detail.filter.finding.2.reason')).toBe('no such line');
  expect(screen.getByTestId('step-detail.filter.from').getAttribute('href')).toBe('/runs/run-1/steps/review-1');
  expect(screen.getByTestId('step-detail.filter.final').getAttribute('href')).toBe('/runs/run-1/review');
  expect(screen.queryByTestId('step-detail.plan.gap')).toBeNull();
});
