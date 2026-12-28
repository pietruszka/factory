// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const REFINEMENT = {
  questions: [{ number: 1, question: 'What does the empty list say?', recommended: 'No todos yet.' }],
  decisions: [{ kind: 'cited', question: 'Where are todos kept?', outcome: 'In one array.', citations: ['src/todos.ts:1'] }],
  criteria: [{ number: 1, check: 'test', text: 'An empty list shows a text.', how: 'Render no todos.' }],
  mockup: {
    version_name: 'FE-123 v1',
    version_id: 'version-1',
    file: 'mockup.figcraft',
    pngs: [{ file: 'v1-1-empty-list.png', url: '/api/runs/run-1/refinement/png/v1-1-empty-list.png', width: 1440, height: 900 }],
  },
  approval: null,
};

afterEach(() => {
  cleanup();
});

function open(status: string, refinement: typeof REFINEMENT | Record<string, unknown> = REFINEMENT): void {
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: DEFAULT_SERVER })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId/refinement', () => HttpResponse.json({ schema_version: 1, refinement })),
    http.get('/api/runs/:runId', () => HttpResponse.json(runDetailBody({ flow: 'C', ticket: 'FE-123', status }))),
  );
  openAt('/runs/run-1/refinement');
}

test('a paused run shows its questions, documents, saved version, PNG and resume commands, with no button', async () => {
  open('awaiting_mockup_approval');
  expect(await see('refinement.pause.state')).toBe('awaiting_mockup_approval · 0 tokens');
  expect(text('refinement.pause.command.1')).toBe('factory resume FE-123 --approve');
  expect(text('refinement.pause.command.2')).toBe('factory resume FE-123 --changes --note "..."');
  expect(text('refinement.questions.1')).toContain('What does the empty list say?Recommended: No todos yet.');
  expect(text('refinement.questions.count')).toBe('1 · each has a recommended default');
  expect(text('refinement.decisions.1')).toContain('src/todos.ts:1');
  expect(text('refinement.criteria.AC-1')).toContain('An empty list shows a text.');
  expect(text('refinement.mockup.version')).toBe('saved version FE-123 v1 · id version-1');
  expect(screen.getByTestId('refinement.mockup.png.v1-1-empty-list.png').getAttribute('href')).toBe('/api/runs/run-1/refinement/png/v1-1-empty-list.png');
  expect(screen.queryByRole('button', { name: /approve|change/i })).toBeNull();
});

test('a revision shows no resume command, because factory would refuse it', async () => {
  open('changes_requested');
  expect(await see('refinement.pause.state')).toBe('changes_requested · revising FE-123 v1');
  expect(screen.queryByTestId('refinement.pause.command.1')).toBeNull();
});

test('an approved run without UI names the approver, the accepted answers, the plan command and no mockup', async () => {
  open('approved', { ...REFINEMENT, mockup: null, approval: { approver: 'user', client: 'cli', at: null } });
  expect(await see('refinement.pause.approval')).toBe(' approved by user with cli');
  expect(text('refinement.questions.count')).toBe('1 · answered · recommended answers accepted on approval');
  expect(text('refinement.questions.1')).toContain('Accepted recommended: No todos yet.');
  expect(text('refinement.pause.command.1')).toBe('factory plan FE-123');
  expect(text('refinement.mockup.none')).toBe('No mockup saved for this run.');
});

test('an approved run shows the accepted version, the plan command and every accepted question as a decision, with no control', async () => {
  open('approved', {
    ...REFINEMENT,
    questions: [
      { number: 1, question: 'What does the empty list say?', recommended: 'No todos yet.' },
      { number: 2, question: 'Do the filters stay?', recommended: 'Yes, disabled.' },
      { number: 3, question: 'Is the list shared?', recommended: 'No, it stays local.' },
    ],
    mockup: {
      ...REFINEMENT.mockup,
      version_name: 'FE-123 v2',
      pngs: ['empty.png', 'list.png', 'error.png'].map((file) => ({ file, url: `/api/runs/run-1/refinement/png/${file}`, width: 1440, height: 900 })),
    },
    approval: { approver: 'user', client: 'cli', at: null },
  });
  expect(await see('refinement.pause.state')).toBe('approved · FE-123 v2');
  expect(text('refinement.pause.approval')).toBe(' approved by user with cli');
  expect(text('refinement.pause.command.1')).toBe('factory plan FE-123');
  expect(text('refinement.pause.hint')).toBe('Read-only hint · run this in the terminal');
  expect(text('refinement.questions.count')).toBe('3 · answered · recommended answers accepted on approval');
  expect(text('refinement.questions.1')).toContain('Accepted recommended: No todos yet.');
  expect(text('refinement.questions.2')).toContain('Accepted recommended: Yes, disabled.');
  expect(text('refinement.questions.3')).toContain('Accepted recommended: No, it stays local.');
  expect(text('refinement.decisions.count')).toBe('4 decisions · local run folder');
  expect(text('refinement.decisions.1.by')).toBe('agent · cited');
  expect(text('refinement.decisions.4')).toContain('Is the list shared?');
  expect(text('refinement.decisions.4.source')).toBe('question 3 · accepted');
  expect(text('refinement.decisions.4.by')).toBe('accepted · recommended');
  expect(text('refinement.mockup.version')).toBe('saved version FE-123 v2 · 3 PNG · approved');
  expect(text('refinement.mockup.png.empty.png')).toBe('empty.png1440×900 · FE-123 v2');
  expect(screen.queryByRole('button', { name: /approve|change|plan/i })).toBeNull();
});

test('a PNG that is gone keeps its tile and says so', async () => {
  open('approved', { ...REFINEMENT, mockup: { ...REFINEMENT.mockup, pngs: [{ file: 'empty.png', url: null, width: null, height: null }] } });
  expect(await see('refinement.mockup.missing.empty.png')).toBe('not in the run folder');
  expect(text('refinement.mockup.png.empty.png')).toBe('empty.png');
});
