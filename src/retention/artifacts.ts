import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join, relative } from 'node:path';

import { FactoryError } from '../platform/errors.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { openRunFolder } from '../run-folder/folder.js';
import { realPathInside } from './confine.js';
import type { ApplyRetentionOptions, RetentionArtifacts } from './clean.js';
import { isActiveRun, isOlderThan, type RetentionRun } from './worktrees.js';

/** Large artifacts go more than this long after the run ended (ADR-014). */
const ARTIFACT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** What goes from a run folder: the ticket snapshot, the prompts, the conversation logs and the evidence. */
const ARTIFACTS = ['ticket.json', 'prompts', 'conversations', 'evidence'] as const;

/**
 * Removes `path` and everything under it, returning the files, links and empty directories removed (relative to
 * `base`). A symlink is removed as a link and never followed, so its target stays. A missing path is nothing to do.
 */
function removeEntry(path: string, base: string, removed: string[]): void {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return;
  if (stat.isDirectory()) {
    const names = readdirSync(path);
    for (const name of names) removeEntry(join(path, name), base, removed);
    rmdirSync(path);
    // A directory that held nothing has no file to stand for it, so its own path is recorded.
    if (names.length === 0) removed.push(relative(base, path));
    return;
  }
  unlinkSync(path);
  removed.push(relative(base, path));
}

/**
 * The run's real folder when it lies inside the real runs root, with every symlink on the way followed; undefined
 * for a name that is not a slug, a folder that is missing, or one that leaves the root through a link.
 */
function runFolderOf(env: NodeJS.ProcessEnv, run: RetentionRun): string | undefined {
  try {
    return realPathInside(resolveFactoryPaths(env).runsRoot, openRunFolder(env, { repo: run.repo, ticket: run.ticket }).path);
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}

/** The run still needs `ticket.json`, `prompts/`, `conversations/` and `evidence/`: it is in a phase, or not past 30 days. */
const folderStillNeeded = (run: RetentionRun, now: number): boolean =>
  isActiveRun(run.status) || run.ended_at === null || !isOlderThan(run.ended_at, now, ARTIFACT_AGE_MS);

/**
 * Deletes `ticket.json`, `prompts/`, `conversations/` and `evidence/` of a run that ended more than 30 days ago, and records one
 * `retention_cleaned` event that lists the paths. Everything else in the run folder, and every event row, stays.
 * A run in a phase, or with no `ended_at`, is never cleaned. A newer run of the same repo and ticket that still
 * needs the folder keeps it too. Returns undefined when nothing was removed (no event then).
 */
export function retainArtifacts(options: ApplyRetentionOptions, run: RetentionRun, newer: readonly RetentionRun[]): RetentionArtifacts | undefined {
  const { env, deps, log } = options;
  const now = deps.now();
  if (folderStillNeeded(run, now)) return undefined;
  if (newer.some((other) => other.repo === run.repo && other.ticket === run.ticket && folderStillNeeded(other, now))) return undefined;
  const folder = runFolderOf(env, run);
  if (folder === undefined) return undefined;

  const removed: string[] = [];
  try {
    for (const name of ARTIFACTS) removeEntry(join(folder, name), folder, removed);
  } finally {
    // Whatever was removed is recorded, even when a later removal failed.
    if (removed.length > 0) {
      log.appendEvent({ run_id: run.run_id, type: 'retention_cleaned', payload: { run_folder: folder, paths: removed.sort() } });
    }
  }
  return removed.length === 0 ? undefined : { run_id: run.run_id, paths: removed };
}
