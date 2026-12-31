// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const step = (name: string) => ({
  step: name, attempt: 1, role: 'builder', model: null, purpose: null, exit_reason: null, status: 'done',
  started_at: '2026-12-01T00:00:00.000Z', ended_at: '2026-12-01T00:01:00.000Z', usage: EMPTY_TOTALS,
});
const part = (n: number, state: string, over: Record<string, unknown> = {}) => ({
  part: n, total: 3, title: `Piece ${n}`, state, fix_loops: { count: n - 1, cap: 2 }, duration: '1m 0s', usage: { ...EMPTY_TOTALS, cost: '$1.50 reported' }, pr: null, ...over,
});
const pull = (number: number) => ({ number, url: `https://example.invalid/pull/${number}` });
const STEPS = [step('plan'), step('p1-build'), step('p2-build'), step('p3-build')];

afterEach(() => {
  cleanup();
});

function open(run: Record<string, unknown>) {
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: DEFAULT_SERVER })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId', () => HttpResponse.json(runDetailBody(run))),
  );
  openAt('/runs/run-1');
}

/** The steps and part rows of the table, top to bottom. */
const order = (): string[] =>
  screen.getAllByTestId(/^run-detail\.steps\.(part\.\d\.title|.*\.label|whole-ticket)$/).map((node) => node.textContent);

test('a passed run groups its steps by part and links every pull request', async () => {
  open({ steps: [...STEPS, step('explore-1')], fix_loops: { count: 3, cap: 2 }, pr: pull(214), parts: [1, 2, 3].map((n) => part(n, 'done', { pr: pull(211 + n) })) });

  expect(await see('run-detail.steps.part.1.title')).toBe('Part 1 of 3Piece 1');
  expect(order()).toEqual(['plan', 'Part 1 of 3Piece 1', 'p1-build', 'Part 2 of 3Piece 2', 'p2-build', 'Part 3 of 3Piece 3', 'p3-build', 'Whole ticketafter the last part', 'explore-1', '5 steps']);
  for (const n of [212, 213, 214]) expect(screen.getByTestId(`run-detail.header.pr.${n}`).getAttribute('href')).toBe(pull(n).url);
  expect(screen.getByTestId('run-detail.steps.part.2.pr').getAttribute('href')).toBe(pull(213).url);
  expect(text('run-detail.steps.part.2.cost')).toBe('$1.50 reported');
  expect(text('run-detail.header.fix-loops')).toBe('3');
  expect(text('run-detail.header.fix-loops-cap')).toBe('max 2 per part');
  expect(screen.queryByTestId('run-detail.header.part')).toBeNull();
});

test('a run that failed in the third part names it and links no pull request', async () => {
  open({ status: 'needs_human', steps: STEPS, parts: [part(1, 'done'), part(2, 'done'), part(3, 'failed')] });

  expect(await see('run-detail.header.part')).toBe('3 of 3 \u00b7 Piece 3');
  expect([1, 2, 3].map((n) => text(`run-detail.steps.part.${n}.state`))).toEqual(['done', 'done', 'failed']);
  expect(text('run-detail.steps.part.3.fix-loops')).toBe('fix loops 2 / 2');
  expect(screen.queryAllByTestId(/\.pr(\.|$)/)).toEqual([]);
});

test('a run with one part has no part rows', async () => {
  open({ steps: [step('plan'), step('build')], pr: pull(212) });

  expect(await see('run-detail.header.pr')).toBe('PR #212');
  expect(order()).toEqual(['plan', 'build', '2 steps']);
  expect(text('run-detail.header.fix-loops')).toBe('0 / 2');
});
