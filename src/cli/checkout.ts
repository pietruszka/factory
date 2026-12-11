import { existsSync } from 'node:fs';
import { basename } from 'node:path';

import { z } from 'zod';

import { loadConfig } from '../config/load.js';
import { refused } from '../platform/errors.js';
import { isSlug } from '../run-folder/path.js';
import { runGit } from '../worktree/git.js';

const repoNameSchema = z.string().brand<'RepoName'>();

/** A repo config file name that `isSlug` accepted. A plain string everywhere it is stored. */
export type RepoName = z.infer<typeof repoNameSchema>;

function isRepoName(value: string): value is RepoName {
  return isSlug(value);
}

/** The repo name of a config file. Refuses a name that is not a slug before any run row is written. */
export function repoNameFromFile(file: string): RepoName {
  const name = basename(file, '.yaml');
  if (!isRepoName(name)) {
    throw refused({
      code: 'repo_name_invalid',
      message: `The repo name "${name}" comes from "${basename(file)}", which is not a slug. Rename it to a slug, for example "my-app.yaml".`,
      where: file,
      next: 'Use letters, digits, ".", "_" or "-" only, and not "." or "..".',
    });
  }
  return name;
}

/** The top folder of the git checkout that contains `cwd`. Refuses a folder that is not in a git checkout. */
export function checkoutRoot(env: NodeJS.ProcessEnv, cwd: string, command: string): string {
  const top = existsSync(cwd)
    ? runGit(env, cwd, ['rev-parse', '--show-toplevel'], { profile: 'user' })
    : undefined;
  if (!top?.ok || top.stdout === '') {
    throw refused({
      code: 'checkout_invalid',
      message: `${cwd} is not inside a git checkout, so factory cannot tell which repo to ${command} a run in.`,
      where: cwd,
      next: `Run \`factory ${command} <ticket>\` from inside the work-repo checkout the run was started from.`,
    });
  }
  return top.stdout;
}

/** The repo name of a checkout: the basename of the repo config file that matches it (the `runs.repo` value). */
export const repoNameOf = (env: NodeJS.ProcessEnv, checkout: string): RepoName =>
  repoNameFromFile(loadConfig({ env, repoPath: checkout }).files.repo);
