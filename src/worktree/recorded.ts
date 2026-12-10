import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
import { refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { resolveComparablePath } from '../platform/path-helpers.js';

/** True when `recorded` names the same folder as `path`, links followed. */
const samePath = (recorded: string, path: string): boolean =>
  resolveComparablePath(recorded) === resolveComparablePath(path);

/** The path on the run's latest `worktree_created`, unless a later `worktree_removed` names that same path. */
export function recordedWorktree(reader: EventLogReadOnly, runId: string): string | undefined {
  const latest = <T extends 'worktree_created' | 'worktree_removed'>(
    type: T,
  ): { id: number; payload: EventPayload<T> } | undefined => {
    const row = reader.query(
      'SELECT id, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
      runId,
      type,
    )[0];
    if (row === undefined || !jsonText.safeParse(row.payload_json).success) return undefined;
    return { id: Number(row.id), payload: readPayload(row, type) };
  };
  const created = latest('worktree_created');
  const removed = latest('worktree_removed');
  if (created === undefined) return undefined;
  const path = created.payload.path;
  return removed !== undefined && removed.id > created.id && samePath(removed.payload.path, path) ? undefined : path;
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
