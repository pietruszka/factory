// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { editorUri } from '../../ui/format';
import { click } from '../support/click';
import { linkIn, RUN_FOLDER, RUN_URI, WORKTREE, WORKTREE_URI } from '../support/editor-link';
import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const AT = '2026-12-01T11:18:52.000Z';
const FILES = ['conversations/build.ndjson', 'evidence/diff.patch', 'evidence/screenshots/build/01.png', 'frozen-tests.json', 'plan.md', 'prompts/build.md', 'prompts/filter-1.md', 'prompts/plan.md', 'prompts/review-1.md', 'prompts/write_tests.md'];
const SHOT = '/api/runs/run_0001/steps/build/1/screenshots/01.png';
const TEXT = '# Goal';

afterEach(() => {
  cleanup();
  server.events.removeAllListeners();
});

/** Opens the page of `step` with `files` over an empty step body. */
function open(step: string, files: Record<string, unknown>, options: { run?: Record<string, unknown>; editor?: string; search?: string } = {}): void {
  const run = {
    ...runDetailBody().run,
    run_id: 'run_0001',
    worktree: WORKTREE,
    run_folder: { path: RUN_FOLDER, files: FILES },
    steps: [{ step, attempt: 1, role: 'builder', model: null, purpose: null, exit_reason: null, status: 'done', started_at: AT, ended_at: AT, usage: EMPTY_TOTALS }],
    ...options.run,
  };
  const shots = [{ file: '01.png', sequence: 1, at: AT, bytes: 68, width: 1, height: 1, url: SHOT }];
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: { ...DEFAULT_SERVER, editor: options.editor } })),
    http.get('/api/runs/:runId/steps/:step/:attempt/conversation', () => HttpResponse.json({
      schema_version: 1,
      conversation: {
        stem: step, live: false, secrets: 0, empty_reason: null, prompt_path: `runs/run_0001/prompts/${step}.md`, prompt_bytes: 2048,
        records: [{ kind: 'prompt', path: `runs/run_0001/prompts/${step}.md`, text: 'Build it.', at: AT }],
      },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt/screenshots', () => HttpResponse.json({
      schema_version: 1,
      screenshots: step === 'build' ? { stem: step, state: 'ok', dir: 'runs/run_0001/evidence/screenshots/build', shots } : null,
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt', () => HttpResponse.json({
      schema_version: 1,
      step: { prompt: 'Build it.', diff: null, plan: [], review: [], gaps: [], ...files },
    })),
    http.get('/api/runs/:runId', () => HttpResponse.json({ schema_version: 1, run })),
  );
  openAt(`/runs/run_0001/steps/${step}/1${options.search ?? ''}`);
}

const BUILT = {
  builder_outputs: {
    changes: [{ path: 'src/a b/100%?.ts', kind: 'modified' }, { path: 'src/old.ts', kind: 'deleted' }],
    run_total: null,
  },
};
const PLAN = {
  plan_md: { state: 'ok', text: TEXT, front_matter: null, body: TEXT, lines: 1, bytes: 6 },
  plan_outputs: { gap: false, ac_count: 1, test_count: 1, manual_count: 0, plan_hash: null, per_test: 'off', approval: 'awaiting', approved_hash: null, approver: null, client: null, approved_at: null, ticket: 'FE-123' },
};
const finding = (file: string | null, line: number | null) => ({ severity: 'blocking', text: 'Look.', file, line });
const filtered = (file: string | null, line: number | null) => ({ ...finding(file, line), decision: 'keep', reason: 'Seen.' });

test.each([
  ['a line and a column', 'src/list.ts', 12, 4, 'vscode://file/tmp/w/src/list.ts:12:4'],
  ['a line', 'src/list.ts', 12, null, 'vscode://file/tmp/w/src/list.ts:12'],
  ['a column without a line', 'src/list.ts', null, 4, 'vscode://file/tmp/w/src/list.ts'],
  ['a line that is not a positive integer', 'src/list.ts', 0, 4, 'vscode://file/tmp/w/src/list.ts'],
  ['a fraction', 'src/list.ts', 1.5, null, 'vscode://file/tmp/w/src/list.ts'],
  ['characters a URI reserves', 'src/a b#c?d%20.ts', null, null, 'vscode://file/tmp/w/src/a%20b%23c%3Fd%2520.ts'],
  ['two dots inside a name', 'src/a..b.ts', null, null, 'vscode://file/tmp/w/src/a..b.ts'],
  ['an empty path', '', 1, null, null],
  ['an absolute path', '/etc/hosts', 1, null, null],
  ['a parent segment', 'src/../../outside.ts', 1, null, null],
  ['a backslash', 'src\\..\\outside.ts', 1, null, null],
  ['a lone surrogate', 'src/\ud800.ts', 1, null, null],
])('editorUri: %s', (_name, path, line, column, uri) => {
  expect(editorUri('vscode', '/tmp/w', path, line, column)).toBe(uri);
});

test('a build step links its prompt, its diff and each changed file that still exists', async () => {
  open('build', BUILT);
  expect(await see('step-detail.outputs.file.src/a b/100%?.ts')).toBe('src/a b/100%?.ts');
  await waitFor(() => expect(linkIn('step-detail.outputs.note')).toBe(`${RUN_URI}/evidence/diff.patch`));
  expect(text('step-detail.prompt.path')).toBe('runs/run_0001/prompts/build.md');
  expect(linkIn('step-detail.prompt.path')).toBe(`${RUN_URI}/prompts/build.md`);
  expect(screen.getByTestId('step-detail.prompt.path').querySelector('a')?.title).toBe('Open in VS Code');
  expect(linkIn('step-detail.outputs.file.src/a b/100%?.ts')).toBe(`${WORKTREE_URI}/src/a%20b/100%25%3F.ts`);
  expect(text('step-detail.outputs.file.src/old.ts')).toBe('src/old.ts');
  expect(linkIn('step-detail.outputs.file.src/old.ts')).toBeNull();
  expect(linkIn('step-detail.plan.note')).toBe(`${RUN_URI}/plan.md`);
});

test('the test step links the frozen list, each frozen test and the files of the attempt', async () => {
  open('write_tests', {
    test_outputs: { frozen: [{ path: 'test/list.test.ts', sha256: 'a'.repeat(64) }], files: [{ path: 'test/new.test.ts', kind: 'added' }, { path: 'test/old.test.ts', kind: 'deleted' }] },
  });
  await see('step-detail.outputs.note');
  await waitFor(() => expect(linkIn('step-detail.outputs.note')).toBe(`${RUN_URI}/frozen-tests.json`));
  expect(linkIn('step-detail.outputs.frozen.test/list.test.ts')).toBe(`${WORKTREE_URI}/test/list.test.ts`);
  expect(linkIn('step-detail.outputs.file.test/new.test.ts')).toBe(`${WORKTREE_URI}/test/new.test.ts`);
  expect(linkIn('step-detail.outputs.file.test/old.test.ts')).toBeNull();
});

test('the plan step links plan.md from the note and the viewer head', async () => {
  open('plan', PLAN);
  expect(await see('step-detail.outputs.note')).toBe('plan.md \u00b7 approvals');
  await waitFor(() => expect(linkIn('step-detail.outputs.note')).toBe(`${RUN_URI}/plan.md`));
  expect(screen.getByRole('link', { name: 'PLAN.MD' }).getAttribute('href')).toBe(`${RUN_URI}/plan.md`);
});

test('a review finding opens at its line, and a path that leaves the worktree stays text', async () => {
  open('review-1', {
    review_outputs: {
      outcome: 'changes_requested', criteria: [], fix_step: null, fix_attempt: null,
      findings: [finding('src/list.ts', 42), finding('../outside.ts', 3), finding('/etc/hosts', 1), finding('src/list.ts', null)],
    },
  });
  expect(await see('step-detail.outputs.finding.1.place')).toBe('src/list.ts:42');
  await waitFor(() => expect(linkIn('step-detail.outputs.finding.1.place')).toBe(`${WORKTREE_URI}/src/list.ts:42`));
  expect(text('step-detail.outputs.finding.2.place')).toBe('../outside.ts:3');
  expect(linkIn('step-detail.outputs.finding.2.place')).toBeNull();
  expect(text('step-detail.outputs.finding.3.place')).toBe('/etc/hosts:1');
  expect(linkIn('step-detail.outputs.finding.3.place')).toBeNull();
  expect(text('step-detail.outputs.finding.4.place')).toBe('not recorded');
});

test('a filter finding without a line opens the file without a line', async () => {
  open('filter-1', { filter_outputs: { gap: null, findings: [filtered('src/list.ts', 42), filtered('src/list.ts', null)] } });
  await see('step-detail.filter.finding.1.place');
  await waitFor(() => expect(linkIn('step-detail.filter.finding.1.place')).toBe(`${WORKTREE_URI}/src/list.ts:42`));
  expect(text('step-detail.filter.finding.2.place')).toBe('src/list.ts');
  expect(linkIn('step-detail.filter.finding.2.place')).toBe(`${WORKTREE_URI}/src/list.ts`);
});

test('the conversation prompt and the open screenshot link their files, and a thumbnail still opens the viewer', async () => {
  open('build', BUILT, { search: '?tab=conversation' });
  expect(await see('step-detail.conversation.prompt.path')).toBe('runs/run_0001/prompts/build.md \u00b7 2.0 KB \u00b7 1 line');
  await waitFor(() => expect(linkIn('step-detail.conversation.prompt.path')).toBe(`${RUN_URI}/prompts/build.md`));
  click('step-detail.tabs.screenshots');
  await screen.findByTestId('step-detail.screenshots.shot.01.png');
  expect(screen.queryByTestId('step-detail.screenshots.viewer')).toBeNull();
  click('step-detail.screenshots.shot.01.png');
  expect(await see('step-detail.screenshots.viewer.file')).toBe('runs/run_0001/evidence/screenshots/build/01.png');
  expect(linkIn('step-detail.screenshots.viewer.file')).toBe(`${RUN_URI}/evidence/screenshots/build/01.png`);
});

test('inspector.editor cursor changes the scheme and the title', async () => {
  open('build', BUILT, { editor: 'cursor' });
  await see('step-detail.prompt.path');
  await waitFor(() => expect(linkIn('step-detail.prompt.path')).toBe('cursor://file/tmp/factory%20home/runs/example-frontend/FE-123/runs/run_0001/prompts/build.md'));
  expect(screen.getByTestId('step-detail.prompt.path').querySelector('a')?.title).toBe('Open in Cursor');
});

test.each([
  ['was removed', { ...WORKTREE, removed: true }],
  ['is missing from disk', { ...WORKTREE, exists: false }],
  ['was never created', null],
])('when the worktree %s, source files are text and run artifacts are still links', async (_name, worktree) => {
  open('build', BUILT, { run: { worktree } });
  await see('step-detail.prompt.path');
  await waitFor(() => expect(linkIn('step-detail.prompt.path')).toBe(`${RUN_URI}/prompts/build.md`));
  expect(text('step-detail.outputs.file.src/a b/100%?.ts')).toBe('src/a b/100%?.ts');
  expect(linkIn('step-detail.outputs.file.src/a b/100%?.ts')).toBeNull();
  expect(screen.getByText('src/a b/100%?.ts').title).toBe('The worktree of this run is unavailable, so this file cannot be opened');
});

test.each([
  ['a missing artifact', { path: RUN_FOLDER, files: [] }],
  ['no run folder', null],
])('%s stays plain text', async (_name, run_folder) => {
  open('build', BUILT, { run: { run_folder } });
  await see('step-detail.outputs.file.src/a b/100%?.ts');
  await waitFor(() => expect(linkIn('step-detail.outputs.file.src/a b/100%?.ts')).not.toBeNull());
  expect(linkIn('step-detail.prompt.path')).toBeNull();
  expect(text('step-detail.outputs.note')).toBe('evidence/diff.patch');
  expect(linkIn('step-detail.outputs.note')).toBeNull();
});

test('clicking a link sends no request', async () => {
  open('build', BUILT);
  await see('step-detail.prompt.path');
  await waitFor(() => expect(linkIn('step-detail.prompt.path')).not.toBeNull());
  await screen.findByTestId('step-detail.tabs.screenshots.count');
  const requests: string[] = [];
  server.events.on('request:start', ({ request }) => { requests.push(request.url); });
  screen.getByRole('link', { name: 'runs/run_0001/prompts/build.md' }).click();
  await new Promise((done) => { setTimeout(done, 50); });
  expect(requests).toEqual([]);
});
