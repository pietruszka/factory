// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { linkIn, RUN_FOLDER, RUN_URI, WORKTREE, WORKTREE_URI } from '../support/editor-link';
import { runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const PNG = '/api/runs/run_0001/refinement/png/v1-1-list.png';
const FILES = ['decisions.md', 'evidence/gates/lint-0.log', 'mockup.figcraft', 'mockup/v1-1-list.png', 'refined-acs.md', 'review.md'];

const finding = (file: string, line: number) => ({ severity: 'blocking', file, line, text: 'Look.', decision: 'keep' });
const REVIEW = {
  text: '# Review draft', verdict: 'changes_requested', ticket: 'FE-123', pr_number: 42, pr_url: null, dropped: 0, filtered: false,
  draft: {
    url: 'https://github.com/example-org/example-frontend/pull/42', ticket: 'FE-123', headSha: 'abc1234', outcome: 'changes_requested', problems: [],
    criteria: [], gates: [], findings: [finding('src/list.ts', 42), finding('../outside.ts', 3), finding('/etc/hosts', 1)],
  },
};
const REFINEMENT = {
  questions: [],
  decisions: [{ kind: 'cited', question: 'Where are todos kept?', outcome: 'In one array.', citations: ['src/todos.ts:1', 'src/a:b.ts:20'] }],
  criteria: [],
  mockup: { version_name: 'FE-123 v1', version_id: 'version-1', file: 'mockup.figcraft', pngs: [{ file: 'v1-1-list.png', url: PNG, width: 1440, height: 900 }] },
  approval: null,
};
const gate = (id: number, log_path: string | null) => ({ id, round: 1, started_at: null, ended_at: null, command: 'npm run lint', exit_code: 0, timed_out: false, log_path, checks: [] });
const ac = (number: number, check: string | null, path: string | null, manual: boolean) => ({ ac: number, text: 'It works.', check, path, manual, result: 'pass', note: null });
const GATES = {
  schema_version: 1, verifiers: [], frozen_paths: [], gaps: [],
  gates: [gate(1, 'runs/run_0001/evidence/gates/lint-0.log'), gate(2, 'runs/run_0001/evidence/gates/gone-1.log'), gate(3, null)],
  ac_map: [ac(1, 'test/list.test.ts::shows the list', 'test/list.test.ts', false), ac(2, null, null, true), ac(3, null, null, false)],
};

afterEach(() => {
  cleanup();
});

function open(tab: string, run: Record<string, unknown> = {}, editor?: string): void {
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: { ...DEFAULT_SERVER, editor } })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId/refinement', () => HttpResponse.json({ schema_version: 1, refinement: REFINEMENT })),
    http.get('/api/runs/:runId/gates', () => HttpResponse.json(GATES)),
    http.get('/api/runs/:runId', () => HttpResponse.json({
      schema_version: 1,
      run: { ...runDetailBody().run, run_id: 'run_0001', worktree: WORKTREE, run_folder: { path: RUN_FOLDER, files: FILES }, ...run },
    })),
  );
  openAt(`/runs/run_0001/${tab}`);
}

function linkNamed(name: string): string | null {
  return screen.getByRole('link', { name }).getAttribute('href');
}

test('the Review tab links review.md and each finding, and a path outside the worktree stays text', async () => {
  open('review', { flow: 'F', review: REVIEW });
  expect(await see('run-detail.review.finding.1.place')).toBe('src/list.ts:42');
  await waitFor(() => expect(linkNamed('review.md')).toBe(`${RUN_URI}/review.md`));
  expect(linkIn('run-detail.review.finding.1.place')).toBe(`${WORKTREE_URI}/src/list.ts:42`);
  expect(text('run-detail.review.finding.2.place')).toBe('../outside.ts:3');
  expect(linkIn('run-detail.review.finding.2.place')).toBeNull();
  expect(text('run-detail.review.finding.3.place')).toBe('/etc/hosts:1');
  expect(linkIn('run-detail.review.finding.3.place')).toBeNull();
});

test('a gate log and an acceptance test are links, and a missing log, a manual check and a missing check are text', async () => {
  open('gates');
  expect(await see('gate-evidence.gate.1.log')).toBe('runs/run_0001/evidence/gates/lint-0.log');
  await waitFor(() => expect(linkIn('gate-evidence.gate.1.log')).toBe(`${RUN_URI}/evidence/gates/lint-0.log`));
  expect(text('gate-evidence.gate.2.log')).toBe('runs/run_0001/evidence/gates/gone-1.log');
  expect(linkIn('gate-evidence.gate.2.log')).toBeNull();
  expect(linkIn('gate-evidence.gate.3.log')).toBeNull();
  expect(text('gate-evidence.map.ac-1.check')).toBe('test/list.test.ts::shows the list');
  expect(linkIn('gate-evidence.map.ac-1.check')).toBe(`${WORKTREE_URI}/test/list.test.ts`);
  expect(text('gate-evidence.map.ac-2.check')).toBe('manual');
  expect(linkIn('gate-evidence.map.ac-2.check')).toBeNull();
  expect(linkIn('gate-evidence.map.ac-3.check')).toBeNull();
});

test('the Refinement tab links its documents, each citation at its line and the mockup files, and a preview still opens the image', async () => {
  open('refinement', { flow: 'C', status: 'awaiting_mockup_approval' });
  expect(await see('refinement.decisions.1.source')).toBe('src/todos.ts:1, src/a:b.ts:20');
  await waitFor(() => expect(linkNamed('src/todos.ts:1')).toBe(`${WORKTREE_URI}/src/todos.ts:1`));
  expect(linkNamed('src/a:b.ts:20')).toBe(`${WORKTREE_URI}/src/a%3Ab.ts:20`);
  expect(linkNamed('decisions.md')).toBe(`${RUN_URI}/decisions.md`);
  expect(linkNamed('refined-acs.md')).toBe(`${RUN_URI}/refined-acs.md`);
  expect(linkIn('refinement.mockup.file.mockup.figcraft')).toBe(`${RUN_URI}/mockup.figcraft`);
  expect(linkIn('refinement.mockup.file.v1-1-list.png')).toBe(`${RUN_URI}/mockup/v1-1-list.png`);
  expect(screen.getByTestId('refinement.mockup.png.v1-1-list.png').getAttribute('href')).toBe(PNG);
});

test('a run whose worktree was cleaned keeps its citations as text and its documents as links', async () => {
  open('refinement', { flow: 'C', status: 'approved', worktree: { ...WORKTREE, removed: true, exists: false } });
  await see('refinement.decisions.1.source');
  await waitFor(() => expect(linkNamed('decisions.md')).toBe(`${RUN_URI}/decisions.md`));
  expect(text('refinement.decisions.1.source')).toBe('src/todos.ts:1, src/a:b.ts:20');
  expect(linkIn('refinement.decisions.1.source')).toBeNull();
});

test('inspector.editor cursor changes the scheme on the run page', async () => {
  open('gates', {}, 'cursor');
  await see('gate-evidence.map.ac-1.check');
  await waitFor(() => expect(linkIn('gate-evidence.map.ac-1.check')).toBe('cursor://file/tmp/cache/worktrees/example%23frontend/run_0001/test/list.test.ts'));
});
