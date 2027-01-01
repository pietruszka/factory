import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { normaliseOrigin } from '../config/origin.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { isWithinOrSamePath, resolveComparablePath } from '../platform/path-helpers.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { draftPrs } from '../run-state/parts.js';
import { ALL_PHASES } from '../run-state/transition.js';
import { draftBranch } from '../run/opening-pr.js';
import { openRecordedWorktree, openWorktreeAt } from '../worktree/handle.js';
import { realPathInside } from './confine.js';
import type { ApplyCleanOptions, RetentionResult, RetentionSkip } from './clean.js';

/** The run fields clean reads. */
export interface RetentionRun {
  run_id: string;
  repo: string;
  ticket: string;
  ended_at: string | null;
  /** Stored `runs.status`. A phase still needs its folder and worktree; any other status does not. */
  status: string;
}

/** True when `status` is a phase of any flow. Stopped statuses are not. */
const isActiveRun = (status: string): boolean => ALL_PHASES.some((phase) => phase === status);

type Outcome = Pick<RetentionResult, 'worktrees_removed' | 'worktrees_skipped'>;

const none = (): Outcome => ({ worktrees_removed: [], worktrees_skipped: [] });

/** True when `recorded` names the same folder as `path`, links followed. */
const samePath = (recorded: string, path: string): boolean =>
  resolveComparablePath(recorded) === resolveComparablePath(path);

/** `recorded_at` of the run's latest outcome when it is `abandoned`; else undefined. Only the latest outcome counts. */
function abandonedAt(reader: EventLogReadOnly, runId: string): string | undefined {
  const row = reader.query('SELECT outcome, recorded_at FROM outcomes WHERE run_id = ? ORDER BY id DESC LIMIT 1', runId)[0];
  return row?.outcome === 'abandoned' ? String(row.recorded_at) : undefined;
}

type Verdict = { due: true } | { due: false; skip?: { reason: string; next: string } };

function recordedCtx(options: ApplyCleanOptions) {
  return { env: options.env, deps: options.deps, log: options.log, reader: options.reader };
}

/** gh's `--repo` value from the worktree origin, or the bare repo name when that origin is not a host/path. */
function codeHostRepo(options: ApplyCleanOptions, runId: string, path: string, fallback: string): string {
  const origin = openWorktreeAt({ ...recordedCtx(options), runId }, path).originUrl();
  if (origin === undefined) return fallback;
  return normaliseOrigin(origin) ?? fallback;
}

/**
 * Whether the run's worktree is eligible: status is `breach` or `refused` and `ended_at` is set, the latest
 * outcome is `abandoned`, or every plan part has a pull request and each of them has a parseable merge time. A `needs_human` run with open process rows
 * waits for a login, so its dev server still uses the worktree. No file time is read. Each merge time is saved as a
 * `pr_merged` event, and a saved one is not asked for again.
 */
async function worktreeDue(options: ApplyCleanOptions, run: RetentionRun, path: string): Promise<Verdict> {
  const { reader, codeHost } = options;
  if ((run.status === 'breach' || run.status === 'refused') && run.ended_at !== null) {
    return { due: true };
  }
  if (abandonedAt(reader, run.run_id) !== undefined) {
    const waits = run.status === 'needs_human' && reader.query('SELECT 1 FROM processes WHERE run_id = ? AND ended_at IS NULL LIMIT 1', run.run_id).length > 0;
    if (!waits) return { due: true };
    return {
      due: false,
      skip: { reason: `Run ${run.run_id} still has its dev server and login window open.`, next: `Run factory kill ${run.ticket}, then factory clean again.` },
    };
  }

  const { drafts, complete } = draftPrs(reader, run.run_id);
  if (!complete) return { due: false };
  // The run stores a bare repo name. gh needs host/owner/name, which is the worktree's origin.
  const repo = codeHostRepo(options, run.run_id, path, run.repo);
  let due = true;
  for (const { number, merged_at: saved } of drafts) {
    if (saved !== undefined) continue;
    try {
      const { mergedAt } = await codeHost.fetchPullRequest(repo, number);
      const merged = jsonText.safeParse(mergedAt);
      if (merged.success && Number.isFinite(Date.parse(merged.data))) {
        options.log.appendEvent({ run_id: run.run_id, type: 'pr_merged', payload: { number, merged_at: merged.data } });
      } else {
        due = false;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const fallback = 'Check access to the code host, then run `factory clean` again. The worktree was left in place.';
      return {
        due: false,
        skip: {
          reason: `The merge time of pull request #${number} could not be read: ${message}`,
          next: error instanceof FactoryError ? error.next : fallback,
        },
      };
    }
  }
  return { due };
}

/** The work-repo checkout a worktree was made from, or a reason it cannot be found. */
function checkoutOf(options: ApplyCleanOptions, runId: string, path: string): { repoPath: string } | { missing: string } {
  const dotGit = join(path, '.git');
  if (statSync(dotGit).isDirectory()) {
    // A standalone clone: its origin is the work repo. `removeWorktree` checks that before it deletes anything.
    const origin = openWorktreeAt({ ...recordedCtx(options), runId }, path).originUrl();
    return origin !== undefined ? { repoPath: origin } : { missing: `${path} has no origin to tell which work repo it came from.` };
  }
  // A linked worktree: `.git` holds `gitdir: <checkout>/.git/worktrees/<name>`.
  const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim();
  if (gitdir === undefined || basename(dirname(gitdir)) !== 'worktrees') return { missing: `${dotGit} does not point at a work-repo checkout.` };
  const repoPath = dirname(dirname(dirname(gitdir)));
  return existsSync(join(repoPath, '.git')) ? { repoPath } : { missing: `The work-repo checkout ${repoPath} is not there.` };
}

/**
 * True when another run's recorded path is strictly inside `path` and that child's `.git` is still there.
 * shortcut: a parent worktree stays while a recorded path inside it still has .git. The next clean removes the parent. Upgrade if one clean must remove both.
 */
function containsRecordedChild(options: ApplyCleanOptions, path: string, runId: string): boolean {
  const parent = resolveComparablePath(path);
  for (const row of options.reader.query('SELECT run_id FROM runs WHERE run_id <> ?', runId)) {
    const child = openRecordedWorktree(recordedCtx(options), String(row.run_id))?.path;
    if (child === undefined || !existsSync(join(child, '.git'))) continue;
    const candidate = resolveComparablePath(child);
    if (candidate !== parent && isWithinOrSamePath(parent, candidate)) return true;
  }
  return false;
}

/** True when a newer run still has this worktree path and still needs it (a phase, or not yet eligible). */
async function newerNeedsWorktree(options: ApplyCleanOptions, path: string, newer: readonly RetentionRun[]): Promise<boolean> {
  for (const other of newer) {
    const otherPath = openRecordedWorktree(recordedCtx(options), other.run_id)?.path;
    if (otherPath === undefined || !samePath(otherPath, path)) continue;
    if (isActiveRun(other.status)) return true;
    const verdict = await worktreeDue(options, other, otherPath);
    if (!verdict.due) return true;
  }
  return false;
}

/** Deletes the branch of each of this run's drafts when the worktree origin is a code-host URL, and returns the deletes that failed. No draft, or no such origin, does nothing. */
async function deletePublishedBranches(options: ApplyCleanOptions, run: RetentionRun, path: string): Promise<RetentionSkip[]> {
  const { drafts } = draftPrs(options.reader, run.run_id);
  if (drafts.length === 0) return [];
  const origin = openWorktreeAt({ ...recordedCtx(options), runId: run.run_id }, path).originUrl();
  if (origin === undefined) return [];
  const repo = normaliseOrigin(origin);
  if (repo === undefined) return [];
  const failed: RetentionSkip[] = [];
  for (const { part } of drafts) {
    try {
      await options.codeHost.deleteBranch({ repo, branch: draftBranch(run.ticket, run.run_id, part), remote: origin, worktree: path });
    } catch (error) {
      if (!(error instanceof FactoryError)) throw error;
      failed.push({ run_id: run.run_id, path, reason: error.message, next: error.next });
    }
  }
  return failed;
}

/**
 * Removes the run's worktree when it is eligible, through `removeWorktree`, and deletes that run's draft
 * branches when the origin is a code-host URL. A failed delete is skipped and the worktree is still removed.
 * Never deletes by hand: a worktree that cannot be removed that way is reported as skipped, with what to do next.
 * A run in a phase, and a path a newer run still needs, are left with no skip line and no branch delete.
 */
export async function retainWorktree(options: ApplyCleanOptions, run: RetentionRun, newer: readonly RetentionRun[]): Promise<Outcome> {
  const { env } = options;
  const path = openRecordedWorktree(recordedCtx(options), run.run_id)?.path;
  if (path === undefined || !existsSync(join(path, '.git'))) return none();
  if (isActiveRun(run.status) || containsRecordedChild(options, path, run.run_id) || (await newerNeedsWorktree(options, path, newer))) {
    return none();
  }

  const skip = (reason: string, next: string): Outcome => ({
    worktrees_removed: [],
    worktrees_skipped: [{ run_id: run.run_id, path, reason, next } satisfies RetentionSkip],
  });

  const verdict = await worktreeDue(options, run, path);
  if (!verdict.due) return verdict.skip === undefined ? none() : skip(verdict.skip.reason, verdict.skip.next);

  // Only folders the factory made under the cache worktrees root are ever removed.
  // The check follows every symlink, ancestors included, and the real path is what gets removed.
  const realPath = realPathInside(resolveFactoryPaths(env).worktreesRoot, path);
  if (realPath === undefined) {
    return skip(`${path} is outside the factory worktrees folder.`, 'Remove it by hand if it is yours, or leave it.');
  }

  const checkout = checkoutOf(options, run.run_id, realPath);
  if ('missing' in checkout) {
    return skip(checkout.missing, 'Restore the work-repo checkout, or run `git worktree prune` there, then run `factory clean` again.');
  }
  const skipped = await deletePublishedBranches(options, run, path);
  try {
    openWorktreeAt({ ...recordedCtx(options), runId: run.run_id }, realPath).remove({ repoPath: checkout.repoPath });
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    skipped.push({ run_id: run.run_id, path, reason: error.message, next: error.next });
    return { worktrees_removed: [], worktrees_skipped: skipped };
  }
  return { worktrees_removed: [{ run_id: run.run_id, path }], worktrees_skipped: skipped };
}
