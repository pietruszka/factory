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
    pngs: [{ file: 'v1-1-empty-list.png', url: '/api/runs/run-1/refinement/png/v1-1-empty-list.png' }],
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

test('a payload that still lists PDFs is read, and no PDF is shown', async () => {
  open('awaiting_mockup_approval', { ...REFINEMENT, mockup: { ...REFINEMENT.mockup, pdfs: ['v1-1-empty-list.pdf'] } });
  expect(await see('refinement.mockup.version')).toBe('saved version FE-123 v1 · id version-1');
  expect(screen.queryByText('v1-1-empty-list.pdf')).toBeNull();
});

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
  expect(text('refinement.questions.count')).toBe('1 · recommended answers accepted');
  expect(text('refinement.questions.1')).toContain('Accepted recommended: No todos yet.');
  expect(text('refinement.pause.command.1')).toBe('factory plan FE-123');
  expect(text('refinement.mockup.none')).toBe('No mockup saved for this run.');
});
