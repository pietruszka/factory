// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test, vi } from 'vitest';

import { click } from '../support/click';
import { runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const NEXT = 'run-detail.next.run-1';
const WORKTREE = { path: '/work/FE-123', mode: 'linked', removed: false, exists: true };
const ACTION = { kind: 'stopped', phase: 'gating', reason: null, gate: null, note: null, commands: ['factory resume FE-123'], exit_code: 1 };
const STOPPED = {
  status: 'needs_human',
  worktree: WORKTREE,
  run_folder: { path: '/home/runs/FE-123/runs/run-1', files: ['evidence/gates/test-3.log'] },
  next_action: { ...ACTION, gate: { command: 'npm test', log_path: 'evidence/gates/test-3.log' } },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(path: string, run: Record<string, unknown>) {
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: { ...DEFAULT_SERVER, editor: 'vscode' } })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId', () => HttpResponse.json(runDetailBody(run))),
  );
  return openAt(path);
}

test.each(['', '/gates', '/events', '/flow'])('a failed gate is named with its log on %s', async (tab) => {
  open(`/runs/run-1${tab}`, STOPPED);
  expect(await see(`${NEXT}.title`)).toBe('Stopped in gating · needs_human (exit 1)');
  expect(text(`${NEXT}.reason`)).toBe('npm test failed.');
  expect(await see(`${NEXT}.gate`)).toBe('evidence/gates/test-3.log');
  expect(screen.getByTestId(`${NEXT}.gate`).querySelector('a')?.getAttribute('href')).toBe('vscode://file/home/runs/FE-123/runs/run-1/evidence/gates/test-3.log');
  expect(text(`${NEXT}.command.1`)).toBe('factory resume FE-123');
});

test('Copy writes only the command, and the worktree path has its own button', async () => {
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  open('/runs/run-1', { ...STOPPED, next_action: { ...ACTION, note: 'Fix it, then run factory resume FE-123.' } });
  await screen.findByTestId(NEXT);
  click(`${NEXT}.copy.1`);
  click(`${NEXT}.copy-path`);
  expect(writeText.mock.calls).toEqual([['factory resume FE-123'], ['/work/FE-123']]);
  expect(text(`${NEXT}.note`)).toBe('Fix it, then run factory resume FE-123.');
});

test('a run whose worktree is gone says so and offers no path', async () => {
  open('/runs/run-1', { ...STOPPED, worktree: { ...WORKTREE, exists: false } });
  expect(await see(`${NEXT}.removed`)).toBe('The worktree was removed, so this run cannot be resumed.');
  expect(screen.queryByTestId(`${NEXT}.copy-path`)).toBeNull();
});

test('a run that waits for approval links the plan', async () => {
  open('/runs/run-1', { status: 'awaiting_approval', next_action: { ...ACTION, kind: 'approval', commands: ['factory approve FE-123'], exit_code: null } });
  expect(await see(`${NEXT}.command.1`)).toBe('factory approve FE-123');
  expect(screen.getByTestId(`${NEXT}.plan`).getAttribute('href')).toBe('/runs/run-1/steps/plan');
});

test('a run that waits for a mockup approval links Refinement and has two commands', async () => {
  const commands = ['factory resume FE-123 --approve', 'factory resume FE-123 --changes --note "..."'];
  open('/runs/run-1', { flow: 'C', status: 'awaiting_mockup_approval', next_action: { ...ACTION, kind: 'mockup', commands, exit_code: null } });
  expect(await see(`${NEXT}.refinement`)).toBe('Refinement');
  expect([text(`${NEXT}.command.1`), text(`${NEXT}.command.2`)]).toEqual(commands);
});

test('a passed run links its pull requests and asks for the outcome', async () => {
  const pr = (number: number) => ({ number, url: `https://github.com/acme/app/pull/${number}` });
  open('/runs/run-1', { pr: pr(7), next_action: { ...ACTION, kind: 'passed', commands: ['factory outcome FE-123 accepted'], exit_code: null } });
  expect(await see(`${NEXT}.command.1`)).toBe('factory outcome FE-123 accepted');
  expect(screen.getByTestId(`${NEXT}.pr.7`).getAttribute('href')).toBe('https://github.com/acme/app/pull/7');
});

test('a run that works normally has no box', async () => {
  open('/runs/run-1', { status: 'building' });
  expect(await see('run-detail.header.status')).toBe('building');
  expect(screen.queryByTestId(NEXT)).toBeNull();
});
