import { openRunHistory } from '../event-log/history.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPresentPayload } from '../event-log/payloads.js';
import { refused } from '../platform/errors.js';

/** The path on the run's latest `worktree_created`, unless a later `worktree_removed` names that same path. */
export function recordedWorktree(reader: EventLogReadOnly, runId: string): string | undefined {
  const worktree = openRunHistory(reader, runId).worktree(readPresentPayload);
  return worktree === undefined || worktree.removed ? undefined : worktree.path;
}

/** The recorded path, or `worktree_missing` when the run has none. Does not invent a folder. */
export function requireRecordedWorktree(reader: EventLogReadOnly, runId: string, ticket: string): string {
  const path = recordedWorktree(reader, runId);
  if (path !== undefined) return path;
  throw refused({
    code: 'worktree_missing',
    message: `Run ${runId} of ${ticket} has no recorded worktree. Nothing was started.`,
    where: runId,
    next: `Start a run with factory plan ${ticket}.`,
  });
}
