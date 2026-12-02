import { rmSync } from 'node:fs';

import { refused } from '../platform/errors.js';
import { runGit } from './git.js';

interface WorktreeDiffOptions {
  env: NodeJS.ProcessEnv;
  worktree: string;
  baseCommit: string;
  /** A scratch index file outside the worktree, so the worktree's own index is not touched. */
  indexPath: string;
}

const diffFailed = (worktree: string, stderr: string) =>
  refused({
    code: 'evidence_diff_failed',
    message: `git could not diff ${worktree}: ${stderr}`,
    where: worktree,
    next: 'Check the worktree, then run factory run again.',
  });

/**
 * The patch of everything in the worktree against `baseCommit`, untracked files included, ending in a newline
 * (`runGit` trims stdout, and a patch without it is rejected by `git apply`). Empty when nothing changed.
 * shortcut: `runGit` has the default 1 MiB buffer, so a larger diff fails as `evidence_diff_failed`; stream it when that bites.
 */
export function worktreeDiff({ env, worktree, baseCommit, indexPath }: WorktreeDiffOptions): string {
  const git = (args: readonly string[]) =>
    runGit(env, worktree, args, { profile: 'isolated', extraEnv: { GIT_INDEX_FILE: indexPath } });
  try {
    for (const args of [['read-tree', baseCommit], ['add', '-A', '--', '.']]) {
      const step = git(args);
      if (!step.ok) throw diffFailed(worktree, step.stderr);
    }
    const diff = git(['diff', '--cached', '--binary', baseCommit]);
    if (!diff.ok) throw diffFailed(worktree, diff.stderr);
    return diff.stdout === '' ? '' : `${diff.stdout}\n`;
  } finally {
    rmSync(indexPath, { force: true });
  }
}
