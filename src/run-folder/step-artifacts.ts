import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { FactoryError } from '../platform/errors.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { openRunFolder } from './folder.js';
import { isSlug, runFolderPath } from './path.js';
import { promptStem } from './prompts.js';

export const ATTEMPT = /^[1-9]\d*$/;
export const SHOT_FILE = /^\d{2,}\.png$/;
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface ScreenshotLocation {
  /** Absolute directory that passed the containment check, or the lexical per-run path when it does not exist yet. */
  readonly dir: string;
  /** Posix path relative to the run folder. Never an absolute path. */
  readonly relative: string;
}

export interface StepArtifacts {
  readonly stem: string;
  readonly folder: string | undefined;
  readonly prompt: string;
  readonly conversation: string;
  readonly screenshots: ScreenshotLocation | undefined;
}

/** The run folder path, or undefined when repo/ticket are missing or the folder cannot be opened. */
export function folderOf(env: NodeJS.ProcessEnv, repo: string | null, ticket: string | null): string | undefined {
  if (repo === null || ticket === null) return undefined;
  try {
    return openRunFolder(env, { repo, ticket }).path;
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}

/** Attempt path segment: an integer greater than 0, as a safe integer. */
export function parseAttempt(attempt: string): number | undefined {
  if (!ATTEMPT.test(attempt)) return undefined;
  const value = Number(attempt);
  return Number.isSafeInteger(value) ? value : undefined;
}

function containedDir(base: string, relative: string): string | undefined {
  const absolute = join(base, ...relative.split('/'));
  if (!existsSync(absolute)) return undefined;
  try {
    const root = realpathSync(base);
    const dir = realpathSync(absolute);
    if (dir === root || !isWithinOrSamePath(root, dir)) return undefined;
    return dir;
  } catch {
    return undefined;
  }
}

/**
 * The attempt's screenshot directory at `runs/<runId>/evidence/screenshots/<stem>`.
 * Creates nothing. A missing directory returns the lexical path.
 */
export function screenshotDir(
  env: NodeJS.ProcessEnv,
  ids: { repo: string; ticket: string; runId: string; stem: string },
): ScreenshotLocation | undefined {
  const { repo, ticket, runId, stem } = ids;
  if (!isSlug(repo) || !isSlug(ticket) || !isSlug(runId) || !isSlug(stem)) return undefined;
  const base = runFolderPath(env, repo, ticket);
  const perRun = `runs/${runId}/evidence/screenshots/${stem}`;
  const preferred = containedDir(base, perRun);
  if (preferred !== undefined) return { dir: preferred, relative: perRun };
  return { dir: join(base, 'runs', runId, 'evidence', 'screenshots', stem), relative: perRun };
}

/** Stem and on-disk paths for one step attempt. Writers stay in their own modules. */
export function openStepArtifacts(
  ids: { env: NodeJS.ProcessEnv; repo: string; ticket: string; runId: string },
  stepId: string,
  attempt: number,
): StepArtifacts {
  const stem = promptStem(stepId, attempt);
  return {
    stem,
    folder: folderOf(ids.env, ids.repo, ids.ticket),
    prompt: `runs/${ids.runId}/prompts/${stem}.md`,
    conversation: `runs/${ids.runId}/conversations/${stem}.ndjson`,
    screenshots: screenshotDir(ids.env, { repo: ids.repo, ticket: ids.ticket, runId: ids.runId, stem }),
  };
}
