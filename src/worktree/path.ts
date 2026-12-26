import { join } from 'node:path';

import { resolveFactoryPaths } from '../platform/paths.js';
import { runDirName } from '../platform/run-key.js';
import { isSlug } from '../run-folder/path.js';
import { refused } from '../platform/errors.js';

function assertWorktreeSlug(kind: string, value: string): void {
  if (!isSlug(value)) {
    throw refused({
      code: 'worktree_invalid',
      message: `The ${kind} "${value}" is not a valid name. Use letters, digits, ".", "_" or "-" only, and not "." or "..".`,
      where: kind,
      next: 'Pass a slug, not a path: for example example-frontend as the repo and FE-123 as the ticket.',
    });
  }
}

/**
 * Pure: `<worktreesRoot>/<repo>/<ticket>/<runId>`. Reads env only; creates nothing. Refuses a
 * repo, ticket or run id that is not a slug as `worktree_invalid`. A factory home inside
 * Documents, Desktop or Downloads is refused as `protected_folder` by `resolveFactoryPaths`.
 * D-39 is the cache root, not this extra segment.
 */
export function worktreePath(env: NodeJS.ProcessEnv, repo: string, ticket: string, runId: string): string {
  assertWorktreeSlug('repo', repo);
  const name = runDirName(ticket);
  assertWorktreeSlug('ticket', name);
  assertWorktreeSlug('run', runId);
  return join(resolveFactoryPaths(env).worktreesRoot, repo, name, runId);
}
