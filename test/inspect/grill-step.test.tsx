// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { runDetailBody } from '../support/inspect-fixtures';
import { server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

afterEach(() => {
  cleanup();
});

const CITATION = 'bad citations in decisions.md: src/ui/empty-state.tsx:180 (the file has 64 lines)';

const GRILL = {
  gap: null,
  replaced_by: null,
  sent_back: true,
  attempts: [
    { attempt: 1, status: 'failed', exit_reason: 'malformed', problems: CITATION },
    { attempt: 2, status: 'done', exit_reason: 'ok', problems: null },
  ],
  answers: [{ question: 'Which component renders it?', answer: 'EmptyState.', citations: ['src/ui/empty-state.tsx:18', 'src/ui/list.tsx:4'] }],
  defaults: [{ question: 'Muted text?', choice: 'yes, muted.', undo: 'add a tone prop.', citations: ['ui/theme.css.ts:31'] }],
  questions: [{ number: 1, kind: 'ux', question: 'What does it say?', recommended: 'No todos yet.' }],
  criteria: [{ number: 1, check: 'test', text: 'Empty list shows the message', how: 'render no todos.' }],
};

function open(step: string, grill: Record<string, unknown>, attempt = 2): void {
  const { run } = runDetailBody();
  const row = (name: string, n: number, status: string) => ({
    step: name, attempt: n, role: 'planner', model: null, purpose: null, exit_reason: null, status, started_at: null, ended_at: null, usage: run.totals,
  });
  const attempts = attempt === 1 ? [row(step, 1, 'done')] : [row(step, 1, 'failed'), row(step, 2, 'done')];
  const over: Record<string, unknown> = { flow: 'C', steps: [...attempts, row('mockup-v1', 1, 'done')] };
  server.use(
    http.get('*/api/runs/:id', () => HttpResponse.json(runDetailBody(over))),
    http.get('*/api/runs/:id/steps/:step/:attempt', () => HttpResponse.json({
      schema_version: 1,
      step: { prompt: 'p', diff: null, plan: [], review: [], gaps: ['plan.md'], grill_outputs: { ...GRILL, ...grill } },
    })),
  );
  openAt(`/runs/run-1/steps/${step}/${String(attempt)}`);
}

test('a grill sent back once shows its lists, the citation check and the Refinement link, with no plan slice and no control', async () => {
  open('grill', {});
  expect(await see('step-detail.grill.summary')).toBe('1 answered from the repo · 1 You Decide · 1 open questions · 1 criteria');
  expect(text('step-detail.outputs.note')).toBe('grill.json');
  expect(text('step-detail.attempts.note')).toBe('attempts of grill only · attempt 1 was sent back once by the citation check');
  expect(screen.getByTestId('step-detail.grill.refinement').getAttribute('href')).toBe('/runs/run-1/refinement');
  expect(text('step-detail.grill.check')).toBe('Citation check · sent the reply back once · passed on attempt 2');
  expect(text('step-detail.grill.attempt.1')).toBe(`failed · malformed · ${CITATION}`);
  expect(text('step-detail.grill.attempt.2')).toBe('done');
  expect(text('step-detail.grill.answer.1')).toBe('Which component renders it?Answer: EmptyState.src/ui/empty-state.tsx:18src/ui/list.tsx:4');
  expect(text('step-detail.grill.default.1')).toBe('Muted text?Default: yes, muted. Undo: add a tone prop.ui/theme.css.ts:31');
  expect(text('step-detail.grill.question.1')).toBe('What does it say?uxRecommended: No todos yet.');
  expect(text('step-detail.grill.criterion.AC-1')).toBe('Empty list shows the messageCheck: render no todos.');
  expect(text('step-detail.why')).toContain('The run then drew the mockup.');
  expect(screen.queryByRole('heading', { name: 'Plan slice' })).toBeNull();
  expect(screen.queryByRole('button', { name: /approve|change|rerun|edit/i })).toBeNull();
});

test('a grill that passed on attempt 1 says it was not sent back', async () => {
  open('grill', { sent_back: false, attempts: [{ attempt: 1, status: 'done', exit_reason: 'ok', problems: null }] }, 1);
  expect(await see('step-detail.grill.check')).toBe('Citation check · passed on attempt 1 · the reply was not sent back');
  expect(text('step-detail.attempts.note')).toBe('attempts of grill only');
  expect(screen.queryByTestId('step-detail.grill.attempt.1')).toBeNull();
});

test('a reply sent back for broken JSON is not blamed on the citation check', async () => {
  open('grill', { attempts: [{ attempt: 1, status: 'failed', exit_reason: 'malformed', problems: 'not JSON' }, GRILL.attempts[1]] });
  expect(await see('step-detail.grill.check')).toBe('Citation check · passed on attempt 2 · the reply was sent back once for another problem');
  expect(text('step-detail.attempts.note')).toBe('attempts of grill only · attempt 1 was sent back once');
});

test('a grill a revision replaced, and one with no file, show a gap line', async () => {
  open('grill', { gap: 'replaced', replaced_by: { step: 'grill-v2', attempt: 1 } });
  expect(await see('step-detail.grill.gap')).toContain('grill.json now holds the reply of grill-v2, attempt 1.');
  expect(screen.queryByTestId('step-detail.why')).toBeNull();
  cleanup();
  open('grill-v2', { gap: 'missing' });
  expect(await see('step-detail.grill.gap')).toContain('grill.json is missing or cannot be read');
});
