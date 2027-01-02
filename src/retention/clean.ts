import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { jsonNumber, jsonText } from '../platform/json.js';
import type { CodeHost } from '../ports/code-host.js';
import { retainWorktree, type RetentionRun } from './worktrees.js';

export interface ApplyCleanOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  /** Write side of the event log, for `worktree_removed` and `pr_merged` events only. */
  log: EventLog;
  reader: EventLogReadOnly;
  codeHost: CodeHost;
}

interface RetentionWorktree {
  run_id: string;
  path: string;
}

export interface RetentionSkip extends RetentionWorktree {
  reason: string;
  /** What the person can do about it. */
  next: string;
}

export interface RetentionResult {
  worktrees_removed: RetentionWorktree[];
  worktrees_skipped: RetentionSkip[];
}

/**
 * Removes eligible worktrees for every run in the event log: a merged pull request, an abandoned
 * outcome, or a `breach` / `refused` run with `ended_at`. There is no age wait. Event rows are never
 * deleted, and run folders are left alone.
 *
 * Each run is judged on its own latest outcome and its `draft_pr` events, one per plan part. A shared recorded worktree path
 * is left when a newer run still needs it. Newer is later in `started_at`, `rowid` order. A run in a
 * phase keeps its own worktree.
 */
export async function applyClean(options: ApplyCleanOptions): Promise<RetentionResult> {
  const runs = options.reader
    .query('SELECT run_id, repo, ticket, status, ended_at FROM runs ORDER BY started_at, rowid')
    .map((row): RetentionRun => {
      const endedText = jsonText.safeParse(row.ended_at);
      const endedNumber = jsonNumber.safeParse(row.ended_at);
      return {
        run_id: String(row.run_id),
        repo: String(row.repo),
        ticket: String(row.ticket),
        status: String(row.status),
        ended_at: endedText.success ? endedText.data : endedNumber.success ? String(endedNumber.data) : null,
      };
    });

  const result: RetentionResult = { worktrees_removed: [], worktrees_skipped: [] };
  for (const [index, run] of runs.entries()) {
    const newer = runs.slice(index + 1);
    const worktree = await retainWorktree(options, run, newer);
    result.worktrees_removed.push(...worktree.worktrees_removed);
    result.worktrees_skipped.push(...worktree.worktrees_skipped);
  }
  return result;
}
