import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { loadConfig } from '../../src/config/load.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { runOpeningPr } from '../../src/run/opening-pr.js';
import { sessionOf } from '../../src/session/session.js';
import { openWorktree, type WorktreeCtx } from '../../src/worktree/handle.js';
import { takeSnapshot } from '../../src/write-scope/snapshot.js';
import { cleanupEventLogTest, errorFields, thrownBy } from '../support/event-log.js';
import { git } from '../support/work-repo.js';
import { eventsOf, worktreeFixture, type WorktreeFixture } from '../support/worktree-fixture.js';

afterEach(cleanupEventLogTest);

function ctxOf(fx: WorktreeFixture): WorktreeCtx & { config: ReturnType<typeof loadConfig>['config'] } {
  return {
    env: fx.sb.env,
    deps: fx.deps,
    log: fx.log,
    reader: fx.reader,
    config: loadConfig({ env: fx.sb.env, repoPath: fx.repo.path }).config,
  };
}

function createAt(fx: WorktreeFixture, ticket: string, runId: string) {
  return openWorktree(ctxOf(fx), { repo: 'example-frontend', ticket, runId }).create({
    repoPath: fx.repo.path,
    baseCommit: fx.repo.baseCommit,
  });
}

test('a .DS_Store that macOS writes is in no snapshot, diff or commit, at any depth', () => {
  const fx = worktreeFixture();
  const { path } = createAt(fx, 'FE-123', 'run-1');
  const tree = openWorktree(ctxOf(fx), { repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1' });
  const tempDir = join(fx.sb.tmp, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const snapshot = () => takeSnapshot({ env: fx.sb.env, cwd: path, snapshotIgnore: [], tempDir });
  const before = snapshot();

  for (const folder of ['.', 'src']) writeFileSync(join(path, folder, '.DS_Store'), 'x');
  expect(snapshot()).toBe(before);

  writeFileSync(join(path, 'src', 'new.ts'), 'export {};\n');
  expect(tree.changedPaths({ baseCommit: fx.repo.baseCommit, tempDir })).toEqual(['src/new.ts']);
  git(path, 'config', 'user.name', 'example-dev');
  git(path, 'config', 'user.email', 'dev@example.test');
  expect(tree.commitAll('feat: new')).toEqual({ ok: true });
  expect(git(path, 'show', '--name-only', '--format=', 'HEAD')).toBe('src/new.ts');
});

describe('openWorktree', () => {
  test('create through the handle puts run-1 at example-frontend/FE-123/run-1 and records allowed_paths []', () => {
    const fx = worktreeFixture();

    const created = createAt(fx, 'FE-123', 'run-1');

    const path = join(fx.worktreesRoot, 'example-frontend', 'FE-123', 'run-1');
    expect(created.path).toBe(path);
    expect(existsSync(join(path, '.git'))).toBe(true);
    expect(eventsOf(fx.reader, 'run-1', 'worktree_created').map((event) => event.payload)).toEqual([
      { path, base_commit: fx.repo.baseCommit, mode: 'linked', allowed_paths: [] },
    ]);
  });

  test('a run gets its worktree while two others build, because planning changes no file', () => {
    const fx = worktreeFixture();
    fx.addBuilding('run-2', 'FE-2', ['src/a/**']);
    fx.addBuilding('run-3', 'FE-3');

    expect(existsSync(createAt(fx, 'FE-123', 'run-1').path)).toBe(true);
  });

  test('create refuses an existing destination and leaves keep.txt untouched', () => {
    const fx = worktreeFixture();
    const path = join(fx.worktreesRoot, 'example-frontend', 'FE-123', 'run-1');
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'keep.txt'), 'kept\n');

    expect(errorFields(thrownBy(() => createAt(fx, 'FE-123', 'run-1')))).toEqual({
      isFactoryError: true,
      code: 'worktree_invalid',
      message: `The worktree destination ${path} already exists.`,
      where: path,
      next: 'Remove it with removeWorktree, or pick another ticket. Existing content is never overwritten.',
      exitCode: 2,
    });
    expect(readFileSync(join(path, 'keep.txt'), 'utf8')).toBe('kept\n');
  });
});

describe('runOpeningPr', () => {
  test('an empty ticket summary stops runOpeningPr as pr_commit_failed and pushes nothing', async () => {
    const fx = worktreeFixture();
    const created = createAt(fx, 'FE-123', 'run-1');
    writeFileSync(join(created.path, 'src', 'extra.ts'), 'export const extra = 1;\n');
    const folder = openRunFolder(fx.sb.env, { repo: 'example-frontend', ticket: 'FE-123' });
    folder.create();
    folder.run('run-1').create();
    writeFileSync(
      join(folder.path, 'runs', 'run-1', 'ticket.json'),
      `${JSON.stringify({
        ticket: {
          key: 'FE-123',
          summary: '',
          description: 'Example description.',
          acceptanceCriteria: 'Given a checkout, the draft step stops.',
          status: 'To Do',
        },
        hash: { digest: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' },
      })}\n`,
    );
    writeFileSync(join(folder.path, 'runs', 'run-1', 'plan.md'), '# Plan\n');
    fx.log.updateRunStatus('run-1', 'opening_pr');
    const codeHost = createRecordingCodeHost({});

    let error: unknown;
    try {
      const run = sessionOf({ env: fx.sb.env, deps: fx.deps, log: fx.log, reader: fx.reader }).getRun('run-1');
      await runOpeningPr(run, {
        config: ctxOf(fx).config,
        checkout: fx.repo.path,
        codeHost,
        plan: { checks: [], parts: [] },
      });
    } catch (caught) {
      error = caught;
    }

    expect(errorFields(error)).toEqual({
      isFactoryError: true,
      code: 'pr_commit_failed',
      message: 'Ticket FE-123 has an empty summary, so nothing was committed and branch factory/FE-123-run-1 was not pushed.',
      where: 'commit',
      next: 'Ticket FE-123 has an empty summary, so nothing was committed and branch factory/FE-123-run-1 was not pushed.',
      exitCode: 1,
    });
    expect(codeHost.calls).toEqual([]);
    expect(git(created.path, 'rev-parse', 'HEAD')).toBe(fx.repo.baseCommit);
  });
});
