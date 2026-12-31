// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test, vi } from 'vitest';

import { click } from '../support/click';
import { runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const PATH = '/tmp/factory-cache/worktrees/example-frontend/run_0001';
const SPACED = '/tmp/factory cache/worktrees/example-frontend/run_0001';

const GATES = {
  schema_version: 1,
  gates: [],
  verifiers: [],
  frozen_paths: [],
  ac_map: [],
  gaps: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function install(over: Record<string, unknown> = {}): string[] {
  const written: string[] = [];
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: async (value: string) => {
        written.push(value);
      },
    },
  });
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: DEFAULT_SERVER })),
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId/gates', () => HttpResponse.json(GATES)),
    http.get('/api/runs/:runId', () => HttpResponse.json(runDetailBody(over))),
  );
  return written;
}

function present(over: Record<string, unknown> = {}) {
  return {
    worktree: { path: PATH, mode: 'linked', removed: false, exists: true },
    app_run: { command: 'npm run dev', port: 5173, cwd: null, url: 'http://localhost:5173' },
    ...over,
  };
}

test('the worktree strip stays hidden when worktree is null', async () => {
  install();
  openAt('/runs/run-1');
  expect(await see('run-detail.header.title')).toBe('FE-123');
  expect(screen.queryByTestId('run-detail.worktree.path')).toBeNull();
  expect(screen.queryByTestId('run-detail.worktree.copy')).toBeNull();
});

test('a present worktree with no app_run shows the stored path and copies that path', async () => {
  const written = install({
    worktree: { path: PATH, mode: 'linked', removed: false, exists: true },
    app_run: null,
  });
  openAt('/runs/run-1');
  expect(await see('run-detail.worktree.path')).toBe(PATH);
  expect(screen.queryByTestId('run-detail.worktree.command')).toBeNull();
  click('run-detail.worktree.copy');
  expect(written).toEqual([PATH]);
});

test('a present worktree with app_run shows the run command, copies it, and links the url', async () => {
  const written = install(present());
  openAt('/runs/run-1');
  expect(await see('run-detail.worktree.path')).toBe(PATH);
  expect(text('run-detail.worktree.command')).toBe(`(cd ${PATH} && export PORT=5173 && npm run dev)`);
  expect(screen.getByTestId('run-detail.worktree.url')).toHaveProperty('href', 'http://localhost:5173/');
  click('run-detail.worktree.command-copy');
  expect(written).toEqual([`(cd ${PATH} && export PORT=5173 && npm run dev)`]);
});

test('a path with a space or a quote is single-quoted in the run command', async () => {
  install(present({
    worktree: { path: SPACED, mode: 'linked', removed: false, exists: true },
  }));
  openAt('/runs/run-1');
  expect(await see('run-detail.worktree.command')).toBe(`(cd '${SPACED}' && export PORT=5173 && npm run dev)`);
  cleanup();
  const quoted = "/tmp/factory's/run_0001";
  install(present({
    worktree: { path: quoted, mode: 'linked', removed: false, exists: true },
  }));
  openAt('/runs/run-1');
  expect(await see('run-detail.worktree.command')).toBe(`(cd '/tmp/factory'\\''s/run_0001' && export PORT=5173 && npm run dev)`);
});

test('a removed or missing worktree shows the historical path, a removed badge, and no copy or run app', async () => {
  install({
    worktree: { path: PATH, mode: 'linked', removed: true, exists: false },
    app_run: { command: 'npm run dev', port: 5173, cwd: null, url: 'http://localhost:5173' },
  });
  openAt('/runs/run-1');
  expect(await see('run-detail.worktree.path')).toBe(PATH);
  expect(text('run-detail.worktree.removed')).toBe('removed');
  expect(screen.queryByTestId('run-detail.worktree.copy')).toBeNull();
  expect(screen.queryByTestId('run-detail.worktree.command')).toBeNull();
  expect(screen.queryByTestId('run-detail.worktree.url')).toBeNull();
});

test('the worktree strip stays on the gates and event log tabs', async () => {
  install(present());
  openAt('/runs/run-1/gates');
  expect(await see('run-detail.worktree.path')).toBe(PATH);
  expect(text('run-detail.worktree.command')).toBe(`(cd ${PATH} && export PORT=5173 && npm run dev)`);
  openAt('/runs/run-1/events');
  expect(await see('run-detail.worktree.path')).toBe(PATH);
  expect(text('run-detail.header.title')).toBe('FE-123');
});
