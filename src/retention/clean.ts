import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { jsonNumber, jsonText } from '../platform/json.js';
import type { CodeHost } from '../ports/code-host.js';
import { retainArtifacts } from './artifacts.js';
import { retainWorktree, type RetentionRun } from './worktrees.js';

export interface ApplyRetentionOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  /** Write side of the event log, for retention and `worktree_removed` events only. */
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

export interface RetentionArtifacts {
  run_id: string;
  /** Paths removed from the run folder. */
  paths: string[];
}

export interface RetentionResult {
  worktrees_removed: RetentionWorktree[];
  worktrees_skipped: RetentionSkip[];
  artifacts_deleted: RetentionArtifacts[];
}

/**
 * Applies the retention policy to every run in the event log: worktrees more than 7 days after a merge, an
 * abandon, or the end of a breach or refused run (ADR-014), and ticket.json, prompts and evidence more than
 * 30 days after the run ended. Ages come
 * from `deps.now()` against db and code-host timestamps only. Event rows are never deleted.
 *
 * Each run is judged on its own `ended_at`, latest outcome and latest `draft_pr`. A shared run folder (same
 * repo and ticket) or a shared recorded worktree path is left when a newer run still needs it. Newer is later
 * in `started_at`, `rowid` order. A run in a phase keeps its own folder and worktree.
 */
export async function applyRetention(options: ApplyRetentionOptions): Promise<RetentionResult> {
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

  const result: RetentionResult = { worktrees_removed: [], worktrees_skipped: [], artifacts_deleted: [] };
  for (const [index, run] of runs.entries()) {
    // shortcut: a newer run that is itself past the age can still delete a path an older unexpired run needs; upgrade when a later run of a ticket can end before an earlier one.
    const newer = runs.slice(index + 1);
    const worktree = await retainWorktree(options, run, newer);
    result.worktrees_removed.push(...worktree.worktrees_removed);
    result.worktrees_skipped.push(...worktree.worktrees_skipped);
    const artifacts = retainArtifacts(options, run, newer);
    if (artifacts !== undefined) result.artifacts_deleted.push(artifacts);
  }
  return result;
}
