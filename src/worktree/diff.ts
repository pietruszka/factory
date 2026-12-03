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

const DIFF_MAX_BUFFER = 256 * 1024 * 1024;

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
 * shortcut: the three git calls buffer at most 256 MiB; a larger diff still fails as evidence_diff_failed and runBuild stops the run needs_human. Stream the diff to the file when a real change exceeds 256 MiB.
 */
export function worktreeDiff({ env, worktree, baseCommit, indexPath }: WorktreeDiffOptions): string {
  const git = (args: readonly string[]) =>
    runGit(env, worktree, args, {
      profile: 'isolated',
      extraEnv: { GIT_INDEX_FILE: indexPath },
      maxBuffer: DIFF_MAX_BUFFER,
    });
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

/** The sorted paths that differ from `baseCommit`, untracked and deleted files included. Empty when nothing changed. */
export function worktreeChangedPaths({ env, worktree, baseCommit, indexPath }: WorktreeDiffOptions): string[] {
  const git = (args: readonly string[]) =>
    runGit(env, worktree, args, {
      profile: 'isolated',
      extraEnv: { GIT_INDEX_FILE: indexPath },
      maxBuffer: DIFF_MAX_BUFFER,
    });
  try {
    for (const args of [['read-tree', baseCommit], ['add', '-A', '--', '.']]) {
      const step = git(args);
      if (!step.ok) throw diffFailed(worktree, step.stderr);
    }
    const names = git(['diff', '--cached', '--name-only', '-z', '--no-renames', baseCommit]);
    if (!names.ok) throw diffFailed(worktree, names.stderr);
    return names.stdout.split('\0').filter((path) => path !== '').sort();
  } finally {
    rmSync(indexPath, { force: true });
  }
}
