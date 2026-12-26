import { existsSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';

import type { RunCommand } from '../../src/ports/run-command.js';
import { cleanCliWith, dataOf, DAY, retentionFixture } from '../support/retention.js';
import { cleanupStatusTest } from '../support/status.js';
import { git } from '../support/work-repo.js';
import { eventsOf } from '../support/worktree-fixture.js';

afterEach(cleanupStatusTest);

const ORIGIN = 'https://github.com/example-org/example-frontend.git';
const REPO = 'github.com/example-org/example-frontend';
const VIEW_ARGS = ['pr', 'view', '42', '--repo', REPO, '--json', 'number,title,url,headRefName,headRefOid,baseRefName,body,mergedAt'];

interface Reply {
  stdout?: string;
  exitCode?: number;
  errorCode?: string;
}

function scriptedGh(reply: Reply): { run: RunCommand; calls: Array<[string, readonly string[]]> } {
  const calls: Array<[string, readonly string[]]> = [];
  const run: RunCommand = (command, args) => {
    calls.push([command, [...args]]);
    const result: { stdout: string; stderr: string; exitCode: number; errorCode?: string } = {
      stdout: reply.stdout ?? '',
      stderr: '',
      exitCode: reply.exitCode ?? 0,
    };
    if (reply.errorCode !== undefined) result.errorCode = reply.errorCode;
    return Promise.resolve(result);
  };
  return { run, calls };
}

function mergedBody(): string {
  return JSON.stringify({
    number: 42,
    title: 'Example change',
    url: 'https://github.com/example-org/example-frontend/pull/42',
    headRefName: 'feat/FE-201-example',
    headRefOid: '1111111111111111111111111111111111111111',
    baseRefName: 'main',
    body: '',
    mergedAt: '2025-12-24T10:00:00.000Z',
  });
}

describe('factory clean reads the merge time from gh', () => {
  test('a merged pull request loses its worktree, and gh is asked for the origin repo', async () => {
    const fx = retentionFixture();
    git(fx.repo.path, 'remote', 'add', 'origin', ORIGIN);
    const seeded = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42 } });
    const { run, calls } = scriptedGh({ stdout: mergedBody() });

    const result = await cleanCliWith(fx.sb.tmp, { deps: fx.deps, run }, ['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(seeded.worktree)).toBe(false);
    expect(calls).toEqual([
      ['gh', VIEW_ARGS],
      ['git', ['-C', seeded.worktree, 'push', ORIGIN, ':refs/heads/factory/FE-201-run-a']],
    ]);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toHaveLength(1);
  });

  test('a worktree with no GitHub origin keeps its worktree and gh is not started', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42 } });
    fx.deps.advance(365 * DAY);
    const { run, calls } = scriptedGh({});

    const result = await cleanCliWith(fx.sb.tmp, { deps: fx.deps, run }, ['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(seeded.worktree)).toBe(true);
    expect(calls).toEqual([]);
    const skipped = dataOf(result).worktrees_skipped as Array<{ reason: string; next: string }>;
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.reason).toContain('example-frontend');
    expect(skipped[0]?.next).toContain('GitHub origin');
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
  });

  test('a pull request that is not merged keeps the worktree after the clock moves a year', async () => {
    const fx = retentionFixture();
    git(fx.repo.path, 'remote', 'add', 'origin', ORIGIN);
    const seeded = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42 } });
    fx.deps.advance(365 * DAY);
    const body = JSON.stringify({
      number: 42,
      title: 'Example change',
      url: 'https://github.com/example-org/example-frontend/pull/42',
      headRefName: 'feat/FE-201-example',
      headRefOid: '1111111111111111111111111111111111111111',
      baseRefName: 'main',
      body: '',
      mergedAt: null,
    });
    const { run } = scriptedGh({ stdout: body });

    const result = await cleanCliWith(fx.sb.tmp, { deps: fx.deps, run }, ['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(seeded.worktree)).toBe(true);
    expect(dataOf(result).worktrees_removed).toEqual([]);
    expect(dataOf(result).worktrees_skipped).toEqual([]);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
  });

  test.each([
    {
      name: 'gh is missing',
      reply: { exitCode: 127, errorCode: 'ENOENT' },
      next: 'Install GitHub CLI (`gh`), then run `factory clean` again.',
      reason: 'gh is not installed',
    },
    {
      name: 'gh is not signed in',
      reply: { exitCode: 4 },
      next: 'Run `gh auth login` yourself, then run `factory clean` again.',
      reason: 'gh is not signed in',
    },
    {
      name: 'the pull request is unknown',
      reply: { exitCode: 1 },
      next: 'Check the repository and the pull request number, then run `factory clean` again.',
      reason: 'was not found',
    },
  ])('$name keeps the worktree and does not use file modification time', async ({ reply, next, reason }) => {
    const fx = retentionFixture();
    git(fx.repo.path, 'remote', 'add', 'origin', ORIGIN);
    const seeded = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42 } });
    // Files were written just now. A year on the injected clock would make them old if clean read mtime.
    fx.deps.advance(365 * DAY);
    const { run } = scriptedGh(reply);

    const result = await cleanCliWith(fx.sb.tmp, { deps: fx.deps, run }, ['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(seeded.worktree)).toBe(true);
    expect(dataOf(result).worktrees_removed).toEqual([]);
    const skipped = dataOf(result).worktrees_skipped as Array<{ reason: string; next: string }>;
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.reason).toContain(reason);
    expect(skipped[0]?.next).toBe(next);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
  });
});
