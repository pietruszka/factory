import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';

import { refused } from '../platform/errors.js';

export interface GitResult {
  ok: boolean;
  stdout: string;
  /** Git's error text when `ok` is false. */
  stderr: string;
}

/** Leaves `.DS_Store` out of a `git add`, at any depth. macOS writes that file by itself, so it is never work of a run. */
export const NO_DS_STORE = ':(exclude,glob)**/.DS_Store';

/** How much of the user's git config the command may see. */
type GitProfile = 'user' | 'isolated';

export interface RunGitOptions {
  /**
   * `user`: the work repo. Reads `$HOME/.gitconfig`. No system config, no prompts.
   * shortcut: repo hooks and core.fsmonitor still run, when FAC-54 item 1 lands in this runner.
   * `isolated`: sandbox unpack and config/load. No global config, hooks off.
   */
  profile: GitProfile;
  /** Extra git variables such as `GIT_INDEX_FILE`. */
  extraEnv?: Readonly<Record<string, string>>;
  /** Bytes for `spawnSync`. Absent leaves Node's 1 MiB default. */
  maxBuffer?: number;
}

/**
 * Runs git in `cwd` with the named profile. The caller must have checked that `cwd` exists.
 * Never throws on a git failure.
 */
export function runGit(
  env: NodeJS.ProcessEnv,
  cwd: string,
  args: readonly string[],
  options: RunGitOptions,
): GitResult {
  const isolated = options.profile === 'isolated';
  const gitArgs = isolated ? ['-c', 'core.hooksPath=/dev/null', ...args] : [...args];
  const isolation: NodeJS.ProcessEnv = {};
  if (isolated) isolation.GIT_CONFIG_GLOBAL = '/dev/null';
  const spawnOptions: SpawnSyncOptionsWithStringEncoding = {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: env.PATH ?? process.env.PATH ?? '',
      HOME: env.HOME ?? '',
      // With no locale set, git on macOS asks the system settings for one at every start, which is slow.
      LC_ALL: 'C',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      ...isolation,
      ...options.extraEnv,
    },
  };
  if (options.maxBuffer !== undefined) spawnOptions.maxBuffer = options.maxBuffer;
  const result = spawnSync('git', gitArgs, spawnOptions);
  const failed = result.error !== undefined || result.status !== 0;
  return {
    ok: !failed,
    stdout: result.stdout.trim(),
    stderr: (result.error?.message ?? result.stderr).trim(),
  };
}

/**
 * The text of `path` at `commit`, or undefined when the commit has no such path. Any other git failure is thrown.
 * `cwd` is the checkout or worktree root.
 */
export function textAtCommit(env: NodeJS.ProcessEnv, cwd: string, commit: string, path: string): string | undefined {
  const listed = runGit(env, cwd, ['ls-tree', '--name-only', commit, '--', path], { profile: 'user' });
  if (listed.ok && listed.stdout === '') return undefined;
  const shown = listed.ok
    ? runGit(env, cwd, ['show', `${commit}:${path}`], { profile: 'user', maxBuffer: 64 * 1024 * 1024 })
    : listed;
  if (shown.ok) return shown.stdout;
  throw refused({
    code: 'base_unreadable',
    message: `git could not read ${path} at the base commit ${commit}: ${shown.stderr}`,
    where: cwd,
    next: 'Check that the base commit is still in this repo, then run the command again.',
  });
}

/** The worktree's origin URL, or undefined when git fails or the value is empty. */
export function worktreeOriginUrl(env: NodeJS.ProcessEnv, path: string): string | undefined {
  const origin = runGit(env, path, ['config', '--get', 'remote.origin.url'], { profile: 'user' });
  if (!origin.ok || origin.stdout === '') return undefined;
  return origin.stdout;
}
