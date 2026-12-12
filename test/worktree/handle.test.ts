import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { loadConfig } from '../../src/config/load.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { runOpeningPr } from '../../src/run/opening-pr.js';
import { openWorktree, type WorktreeCtx } from '../../src/worktree/handle.js';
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

  test('a third run created through the handle is refused as worktree_busy', () => {
    const fx = worktreeFixture();
    fx.recordCreated('run-1', ['src/a/**']);
    fx.addRun({ run_id: 'run-2', ticket: 'FE-2' });
    fx.recordCreated('run-2', ['src/b/**']);
    fx.addRun({ run_id: 'run-3', ticket: 'FE-3' });

    expect(errorFields(thrownBy(() => createAt(fx, 'FE-3', 'run-3')))).toEqual({
      isFactoryError: true,
      code: 'worktree_busy',
      message: '2 runs are already active (run-1, run-2). At most 2 may run at once.',
      where: 'runs',
      next: 'Wait for an active run to finish, or stop one, then start the run again. Runs are not queued.',
      exitCode: 2,
    });
    expect(existsSync(join(fx.worktreesRoot, 'example-frontend', 'FE-3', 'run-3'))).toBe(false);
  });

  test('a second run is refused as worktree_overlap when the active run recorded allowed_paths []', () => {
    const fx = worktreeFixture();
    createAt(fx, 'FE-123', 'run-1');
    fx.addRun({ run_id: 'run-2', ticket: 'FE-2' });

    expect(errorFields(thrownBy(() => createAt(fx, 'FE-2', 'run-2')))).toEqual({
      isFactoryError: true,
      code: 'worktree_overlap',
      message:
        'The allowed paths of this run may overlap those of the active run run-1. Two runs may be active at once only when their paths are disjoint.',
      where: 'run-1',
      next: 'Narrow the allowed paths so they are disjoint from run-1, or wait for it to finish. A run without allowed paths overlaps everything.',
      exitCode: 2,
    });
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
    writeFileSync(
      join(folder.path, 'ticket.json'),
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
    writeFileSync(join(folder.path, 'plan.md'), '# Plan\n');
    fx.log.updateRunStatus('run-1', 'opening_pr');
    const codeHost = createRecordingCodeHost({});

    let error: unknown;
    try {
      await runOpeningPr({
        env: fx.sb.env,
        deps: fx.deps,
        log: fx.log,
        reader: fx.reader,
        repo: 'example-frontend',
        ticket: 'FE-123',
        runId: 'run-1',
        config: ctxOf(fx).config,
        checkout: fx.repo.path,
        worktree: created.path,
        planPath: join(folder.path, 'plan.md'),
        checks: [],
        codeHost,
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
