import { refused } from '../platform/errors.js';
import { withTempIndex } from '../write-scope/temp-index.js';
import { NO_DS_STORE, runGit } from './git.js';

interface WorktreeDiffOptions {
  env: NodeJS.ProcessEnv;
  worktree: string;
  baseCommit: string;
  /** A folder outside the worktree for the scratch index, so the worktree's own index is not touched. Each call has its own file. */
  tempDir: string;
}

const DIFF_MAX_BUFFER = 256 * 1024 * 1024;

const diffFailed = (worktree: string, stderr: string) =>
  refused({
    code: 'evidence_diff_failed',
    message: `git could not diff ${worktree}: ${stderr}`,
    where: worktree,
    next: 'Check the worktree, then run factory run again.',
  });

/** The stdout of git command `last` on a scratch index that holds everything in the worktree. */
function onEverything({ env, worktree, baseCommit, tempDir }: WorktreeDiffOptions, last: readonly string[]): string {
  return withTempIndex(tempDir, (indexPath) => {
    let stdout = '';
    for (const args of [['read-tree', baseCommit], ['add', '-A', '--', '.', NO_DS_STORE], last]) {
      const step = runGit(env, worktree, args, {
        profile: 'isolated',
        extraEnv: { GIT_INDEX_FILE: indexPath },
        maxBuffer: DIFF_MAX_BUFFER,
      });
      if (!step.ok) throw diffFailed(worktree, step.stderr);
      stdout = step.stdout;
    }
    return stdout;
  });
}

/**
 * The patch of everything in the worktree against `baseCommit`, untracked files included, ending in a newline
 * (`runGit` trims stdout, and a patch without it is rejected by `git apply`). Empty when nothing changed.
 * shortcut: the three git calls buffer at most 256 MiB; a larger diff still fails as evidence_diff_failed and runBuild stops the run needs_human. Stream the diff to the file when a real change exceeds 256 MiB.
 */
export function worktreeDiff(options: WorktreeDiffOptions): string {
  const diff = onEverything(options, ['diff', '--cached', '--binary', options.baseCommit]);
  return diff === '' ? '' : `${diff}\n`;
}

/** The sorted paths that differ from `baseCommit`, untracked and deleted files included. Empty when nothing changed. */
export function worktreeChangedPaths(options: WorktreeDiffOptions): string[] {
  const names = onEverything(options, ['diff', '--cached', '--name-only', '-z', '--no-renames', options.baseCommit]);
  return names.split('\0').filter((path) => path !== '').sort();
}

/** The id of the git tree that a commit of everything would have now. `worktreeChangedPaths` takes it as `baseCommit`. */
export function worktreeTree(options: Omit<WorktreeDiffOptions, 'baseCommit'>): string {
  return onEverything({ ...options, baseCommit: 'HEAD' }, ['write-tree']);
}
