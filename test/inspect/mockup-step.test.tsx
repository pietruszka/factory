// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { DataRouter } from 'react-router';
import { afterEach, expect, test } from 'vitest';

import { click } from '../support/click';
import { runDetailBody } from '../support/inspect-fixtures';
import { server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

afterEach(() => {
  cleanup();
});

const URL = '/api/runs/run-1/steps/mockup-v2-fix1/1/mockups';
const png = (file: string) => ({ file, url: `${URL}/${file}`, bytes: 2048, width: 1440, height: 900 });

const MOCKUP = {
  gap: null,
  sent_back_to: null,
  version_name: 'FE-123 v2',
  pngs: [png('v2-1-empty.png'), png('v2-2-list.png'), png('v2-3-error.png'), png('v2-4-loading.png'), png('v2-5-filter-empty.png')],
  answering: { note: 'make the text larger', comments: 0, overlaps: ['Todo list - empty: "Message" overlaps "Hint"'] },
  drawings: [
    { step: 'mockup-v2', overlaps: 1, sent_back_to: 'mockup-v2-fix1' },
    { step: 'mockup-v2-fix1', overlaps: 0, sent_back_to: null },
  ],
};

function open(step: string, mockup: Record<string, unknown> | null, search = ''): DataRouter {
  const { run } = runDetailBody();
  const over: Record<string, unknown> = {
    flow: 'C',
    ticket: 'FE-123',
    steps: [{ step, attempt: 1, role: 'planner', model: null, purpose: null, exit_reason: null, status: 'done', started_at: null, ended_at: null, usage: run.totals }],
  };
  server.use(
    http.get('*/api/runs/:id', () => HttpResponse.json(runDetailBody(over))),
    http.get('*/api/runs/:id/steps/:step/:attempt', () => HttpResponse.json({
      schema_version: 1,
      step: { prompt: 'p', diff: null, plan: [], review: [], gaps: ['plan.md'], mockup_outputs: mockup === null ? null : { ...MOCKUP, ...mockup } },
    })),
  );
  return openAt(`/runs/run-1/steps/${step}/1${search}`);
}

const shown = () => screen.queryAllByTestId(/^step-detail\.mockups\.png\./).map((node) => node.dataset.testid?.replace('step-detail.mockups.png.', ''));

test('a fix drawing shows the request, the overlap check and three PNGs, and View all opens the Mockups tab', async () => {
  const router = open('mockup-v2-fix1', {});
  expect(await see('step-detail.mockup.summary')).toBe('saved version FE-123 v2 · 5 PNG · overlap check passed');
  expect(text('step-detail.outputs.note')).toBe('mockup_exported event');
  expect(text('step-detail.attempts.note')).toBe('attempts of mockup-v2-fix1 only · a fix drawing is its own step (mockup-v2 → mockup-v2-fix1)');
  expect(screen.getByTestId('step-detail.mockup.refinement').getAttribute('href')).toBe('/runs/run-1/refinement');
  expect(text('step-detail.mockup.answering.note')).toBe('make the text larger');
  expect(text('step-detail.mockup.answering.from')).toBe('factory resume FE-123 --changes --note "…" · open FigCraft comments: 0');
  expect(text('step-detail.mockup.answering.fix')).toBe('mockup-v2found 1 overlap, so mockup-v2-fix1 redrew itOverlapTodo list - empty"Message" overlaps "Hint"');
  expect(text('step-detail.mockup.check')).toBe('0 overlapping layers in 5 frames');
  expect(text('step-detail.mockup.drawing.mockup-v2')).toBe('mockup-v2 · 1 overlap · sent back to mockup-v2-fix1');
  expect(text('step-detail.mockup.drawing.mockup-v2-fix1')).toBe('mockup-v2-fix1 · 0 overlaps · saved FE-123 v2 and exported the PNGs');
  expect(text('step-detail.mockup.strip')).toBe('3 of 5 · version FE-123 v2');
  expect(shown()).toEqual(['v2-1-empty.png', 'v2-2-list.png', 'v2-3-error.png']);
  expect(screen.queryByRole('heading', { name: 'Plan slice' })).toBeNull();
  expect(screen.queryByRole('button', { name: /approve|change|rerun|edit/i })).toBeNull();

  click('step-detail.mockup.view-all');
  expect(await see('step-detail.mockups.head')).toBe('version FE-123 v2 · 5 frames · click a mockup to open it full-res');
  expect(router.state.location.search).toBe('?tab=mockups');
  expect(shown()).toHaveLength(5);
  expect(text('step-detail.tabs.mockups.count')).toBe('5');
  expect(text('step-detail.mockups.foot')).toBe('runs/run-1/mockup/ · 5 PNGs · full-res PNG');
});

test('a click on a PNG of the strip opens it full-res, and closing it stays on the Mockups tab', async () => {
  const router = open('mockup-v2-fix1', {});
  await see('step-detail.mockup.strip');
  click('step-detail.mockups.png.v2-2-list.png');
  expect(await see('step-detail.mockups.viewer.file')).toBe('mockup/v2-2-list.png');
  expect(router.state.location.search).toBe('?tab=mockups&shot=v2-2-list.png');
  expect(screen.getByRole('img', { name: 'v2-2-list.png' }).getAttribute('src')).toBe(`${URL}/v2-2-list.png`);
  click('step-detail.mockups.viewer.close');
  expect(screen.queryByTestId('step-detail.mockups.viewer')).toBeNull();
  expect(router.state.location.search).toBe('?tab=mockups');
});

test('a first drawing says it answered no changes', async () => {
  open('mockup-v1', { version_name: 'FE-123 v1', answering: { note: null, comments: 0, overlaps: null }, drawings: [{ step: 'mockup-v1', overlaps: 0, sent_back_to: null }] });
  expect(await see('step-detail.mockup.answering.note')).toBe('first drawing · it answered no changes');
  expect(screen.queryByTestId('step-detail.mockup.answering.from')).toBeNull();
  expect(screen.queryByTestId('step-detail.mockup.answering.fix')).toBeNull();
});

test('a drawing that was sent back shows a gap line on both tabs and no count', async () => {
  open('mockup-v2', { gap: 'sent_back', sent_back_to: 'mockup-v2-fix1', version_name: null, pngs: [], answering: null, drawings: [] });
  expect(await see('step-detail.mockup.gap')).toContain('so mockup-v2-fix1 drew the version again');
  expect(screen.queryByTestId('step-detail.tabs.mockups.count')).toBeNull();
  click('step-detail.tabs.mockups');
  expect(await see('step-detail.mockups.gap')).toContain('This drawing was sent back');
});

test('a missing PNG and an unreadable prompt show their gap, and the other PNGs stay', async () => {
  open('mockup-v2-fix1', { answering: null, pngs: [{ file: 'v2-1-empty.png', url: null, bytes: null, width: null, height: null }, png('v2-2-list.png')] });
  expect(await see('step-detail.mockup.answering.gap')).toContain('The saved prompt of this step is missing');
  expect(text('step-detail.mockups.missing.v2-1-empty.png')).toBe('not in the run folder');
  expect(shown()).toEqual(['v2-1-empty.png', 'v2-2-list.png']);
});

test.each(['build', 'grill'])('?tab=mockups on %s is Overview, with no Mockups tab', async (step) => {
  const router = open(step, null, '?tab=mockups&shot=v2-1-empty.png');
  await see('step-detail.prompt.body');
  expect(screen.queryByTestId('step-detail.tabs.mockups')).toBeNull();
  expect(router.state.location.search).toBe('');
});
