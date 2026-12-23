import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { FactoryError } from '../platform/errors.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { openRunFolder } from './folder.js';
import { isSlug, runFolderPath } from './path.js';
import { promptStem } from './prompts.js';

/** Large artifacts go more than this long after the run ended (ADR-014). Inspector expiry is inclusive. */
export const ARTIFACT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const ATTEMPT = /^[1-9]\d*$/;
export const SHOT_FILE = /^\d{2,}\.png$/;
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const startedAtText = z.string().min(1);

export interface ScreenshotLocation {
  /** Absolute directory that passed the containment check, or the lexical legacy path when neither directory exists. */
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

interface CleanedEvent {
  readonly startedAt: string | null;
  readonly paths: readonly string[];
}

export interface RetentionState {
  readonly nowMs: number;
  readonly events: readonly CleanedEvent[];
  readonly paths: readonly string[];
}

export interface ScreenshotCleanHit {
  readonly at: string | null;
  readonly files: number;
  readonly hit: boolean;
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

/** Inclusive: 30 days or more after `ended_at`. `factory clean` deletes only after a strict 30 days. */
export function inspectorAgedOut(endedAt: string | null, nowMs: number): boolean {
  if (endedAt === null) return false;
  const age = nowMs - Date.parse(endedAt);
  return Number.isFinite(age) && age >= ARTIFACT_AGE_MS;
}

/**
 * One read of this run's `retention_cleaned` events. Does not query `runs`.
 * A payload `readPayload` rejects is swallowed.
 */
export function retentionState(reader: EventLogReadOnly, runId: string, nowMs: number): RetentionState {
  const rows = reader.query(
    `SELECT payload_json, started_at FROM events WHERE run_id = ? AND type = 'retention_cleaned' ORDER BY id`,
    runId,
  );
  const events: CleanedEvent[] = [];
  const paths: string[] = [];
  for (const row of rows) {
    try {
      const parsed = [...readPayload(row, 'retention_cleaned').paths];
      const started = startedAtText.safeParse(row.started_at);
      events.push({ startedAt: started.success ? started.data : null, paths: parsed });
      for (const path of parsed) paths.push(path);
    } catch {
      // A payload readPayload rejects is ignored, same as the step page.
    }
  }
  return { nowMs, events, paths };
}

export function cleanedHasPath(state: RetentionState, path: string): boolean {
  return state.paths.includes(path);
}

function covers(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Prefix match used by screenshot expiry. `evidence/screenshots/build-2` does not cover `build`. */
export function cleanedScreenshotHit(state: RetentionState, prefixes: readonly string[]): ScreenshotCleanHit {
  let at: string | null = null;
  let files = 0;
  let hit = false;
  for (const event of state.events) {
    const matched = event.paths.filter((path) => prefixes.some((prefix) => covers(path, prefix)));
    if (matched.length === 0) continue;
    hit = true;
    if (event.startedAt !== null) at = event.startedAt;
    files += matched.filter((path) => path.endsWith('.png')).length;
  }
  return { at, files, hit };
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
 * The attempt's screenshot directory. Prefers `runs/<runId>/evidence/screenshots/<stem>` when that directory
 * exists and stays inside the run folder, otherwise the flat `evidence/screenshots/<stem>`. Creates nothing.
 */
export function screenshotDir(
  env: NodeJS.ProcessEnv,
  ids: { repo: string; ticket: string; runId: string; stem: string },
): ScreenshotLocation | undefined {
  const { repo, ticket, runId, stem } = ids;
  if (!isSlug(repo) || !isSlug(ticket) || !isSlug(runId) || !isSlug(stem)) return undefined;
  const base = runFolderPath(env, repo, ticket);
  const perRun = `runs/${runId}/evidence/screenshots/${stem}`;
  const legacy = `evidence/screenshots/${stem}`;
  const preferred = containedDir(base, perRun);
  if (preferred !== undefined) return { dir: preferred, relative: perRun };
  const flat = containedDir(base, legacy);
  if (flat !== undefined) return { dir: flat, relative: legacy };
  return { dir: join(base, 'evidence', 'screenshots', stem), relative: legacy };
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
    prompt: `prompts/${stem}.md`,
    conversation: `conversations/${stem}.ndjson`,
    screenshots: screenshotDir(ids.env, { repo: ids.repo, ticket: ids.ticket, runId: ids.runId, stem }),
  };
}
