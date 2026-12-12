import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { normaliseOrigin } from '../config/origin.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { isWithinOrSamePath, resolveComparablePath } from '../platform/path-helpers.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { PHASES } from '../run-state/transition.js';
import { draftBranch } from '../run/opening-pr.js';
import { openRecordedWorktree, openWorktreeAt } from '../worktree/handle.js';
import { realPathInside } from './confine.js';
import type { ApplyRetentionOptions, RetentionResult, RetentionSkip } from './clean.js';

/** A worktree goes more than this long after the merge, the abandon, or the end of a breach or refused run (ADR-014). */
const WORKTREE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The run fields retention reads. */
export interface RetentionRun {
  run_id: string;
  repo: string;
  ticket: string;
  ended_at: string | null;
  /** Stored `runs.status`. A phase still needs its folder and worktree; any other status does not. */
  status: string;
}

/** True when `status` is a phase (`preflight` through `opening_pr`). Stopped statuses are not. */
export const isActiveRun = (status: string): boolean => PHASES.some((phase) => phase === status);

type Outcome = Pick<RetentionResult, 'worktrees_removed' | 'worktrees_skipped'>;

const none = (): Outcome => ({ worktrees_removed: [], worktrees_skipped: [] });

/** True when `time` (ISO-8601) is strictly more than `limitMs` before `now`. Unparseable text is never old. */
export const isOlderThan = (time: string, now: number, limitMs: number): boolean => now - Date.parse(time) > limitMs;

/** True when `recorded` names the same folder as `path`, links followed. */
const samePath = (recorded: string, path: string): boolean =>
  resolveComparablePath(recorded) === resolveComparablePath(path);

/** `recorded_at` of the run's latest outcome when it is `abandoned`; else undefined. Only the latest outcome counts. */
function abandonedAt(reader: EventLogReadOnly, runId: string): string | undefined {
  const row = reader.query('SELECT outcome, recorded_at FROM outcomes WHERE run_id = ? ORDER BY id DESC LIMIT 1', runId)[0];
  return row?.outcome === 'abandoned' ? String(row.recorded_at) : undefined;
}

/** The number of the run's latest `draft_pr` event, when it has a valid one. */
function pullRequestNumber(reader: EventLogReadOnly, runId: string): number | undefined {
  const row = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'draft_pr' ORDER BY id DESC LIMIT 1", runId)[0];
  if (row === undefined || !jsonText.safeParse(row.payload_json).success) return undefined;
  return readPayload(row, 'draft_pr').number;
}

type Verdict = { due: true } | { due: false; skip?: { reason: string; next: string } };

function recordedCtx(options: ApplyRetentionOptions) {
  return { env: options.env, deps: options.deps, log: options.log, reader: options.reader };
}

/** gh's `--repo` value from the worktree origin, or the bare repo name when that origin is not a host/path. */
function codeHostRepo(options: ApplyRetentionOptions, runId: string, path: string, fallback: string): string {
  const origin = openWorktreeAt({ ...recordedCtx(options), runId }, path).originUrl();
  if (origin === undefined) return fallback;
  return normaliseOrigin(origin) ?? fallback;
}

/**
 * Whether the run's worktree is past its limit: status is `breach` or `refused` and `ended_at` is more than
 * 7 days ago, the latest outcome is `abandoned` more than 7 days ago, or the pull request merged more than
 * 7 days ago. Only db and code-host timestamps count; no file time is read.
 */
async function worktreeDue(options: ApplyRetentionOptions, run: RetentionRun, path: string): Promise<Verdict> {
  const { reader, deps, codeHost } = options;
  const now = deps.now();
  if (
    (run.status === 'breach' || run.status === 'refused') &&
    run.ended_at !== null &&
    isOlderThan(run.ended_at, now, WORKTREE_AGE_MS)
  ) {
    return { due: true };
  }
  const abandoned = abandonedAt(reader, run.run_id);
  if (abandoned !== undefined && isOlderThan(abandoned, now, WORKTREE_AGE_MS)) return { due: true };

  const number = pullRequestNumber(reader, run.run_id);
  if (number === undefined) return { due: false };
  // The run stores a bare repo name. gh needs host/owner/name, which is the worktree's origin.
  const repo = codeHostRepo(options, run.run_id, path, run.repo);
  try {
    const { mergedAt } = await codeHost.fetchPullRequest(repo, number);
    const merged = jsonText.safeParse(mergedAt);
    return merged.success && isOlderThan(merged.data, now, WORKTREE_AGE_MS) ? { due: true } : { due: false };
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

/** The work-repo checkout a worktree was made from, or a reason it cannot be found. */
function checkoutOf(options: ApplyRetentionOptions, runId: string, path: string): { repoPath: string } | { missing: string } {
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
function containsRecordedChild(options: ApplyRetentionOptions, path: string, runId: string): boolean {
  const parent = resolveComparablePath(path);
  for (const row of options.reader.query('SELECT run_id FROM runs WHERE run_id <> ?', runId)) {
    const child = openRecordedWorktree(recordedCtx(options), String(row.run_id))?.path;
    if (child === undefined || !existsSync(join(child, '.git'))) continue;
    const candidate = resolveComparablePath(child);
    if (candidate !== parent && isWithinOrSamePath(parent, candidate)) return true;
  }
  return false;
}

/** True when a newer run still has this worktree path and still needs it (a phase, or not past 7 days). */
async function newerNeedsWorktree(options: ApplyRetentionOptions, path: string, newer: readonly RetentionRun[]): Promise<boolean> {
  for (const other of newer) {
    const otherPath = openRecordedWorktree(recordedCtx(options), other.run_id)?.path;
    if (otherPath === undefined || !samePath(otherPath, path)) continue;
    if (isActiveRun(other.status)) return true;
    const verdict = await worktreeDue(options, other, otherPath);
    if (!verdict.due) return true;
  }
  return false;
}

/** Deletes this run's draft branch when the worktree origin is a code-host URL. No draft, or no such origin, does nothing. */
async function deletePublishedBranch(options: ApplyRetentionOptions, run: RetentionRun, path: string): Promise<void> {
  if (pullRequestNumber(options.reader, run.run_id) === undefined) return;
  const origin = openWorktreeAt({ ...recordedCtx(options), runId: run.run_id }, path).originUrl();
  if (origin === undefined) return;
  const repo = normaliseOrigin(origin);
  if (repo === undefined) return;
  await options.codeHost.deleteBranch({
    repo,
    branch: draftBranch(run.ticket, run.run_id),
    remote: origin,
    worktree: path,
  });
}

/**
 * Removes the run's worktree when it is past its limit, through `removeWorktree`, and deletes that run's draft
 * branch when the origin is a code-host URL. A failed delete is skipped and the worktree is still removed.
 * Never deletes by hand: a worktree that cannot be removed that way is reported as skipped, with what to do next.
 * A run in a phase, and a path a newer run still needs, are left with no skip line and no branch delete.
 */
export async function retainWorktree(options: ApplyRetentionOptions, run: RetentionRun, newer: readonly RetentionRun[]): Promise<Outcome> {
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
  const skipped: RetentionSkip[] = [];
  try {
    await deletePublishedBranch(options, run, path);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    skipped.push({ run_id: run.run_id, path, reason: error.message, next: error.next });
  }
  try {
    openWorktreeAt({ ...recordedCtx(options), runId: run.run_id }, realPath).remove({ repoPath: checkout.repoPath });
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    skipped.push({ run_id: run.run_id, path, reason: error.message, next: error.next });
    return { worktrees_removed: [], worktrees_skipped: skipped };
  }
  return { worktrees_removed: [{ run_id: run.run_id, path }], worktrees_skipped: skipped };
}
