import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { isSlug, runFolderPath } from '../run-folder/path.js';
import { promptStem } from '../run-folder/prompts.js';
import {
  cleanedScreenshotHit,
  inspectorAgedOut,
  openStepArtifacts,
  parseAttempt,
  PNG_SIGNATURE,
  retentionState,
  screenshotDir,
  SHOT_FILE,
} from '../run-folder/step-artifacts.js';
import { textCell } from './sql-cells.js';

const indexLine = z.object({
  n: z.string().regex(/^\d{2,}$/),
  file: z.string(),
  at: z.string(),
});

interface ScreenshotShot {
  file: string;
  sequence: number;
  at: string;
  bytes: number;
  width: number;
  height: number;
  url: string;
}

interface ScreenshotsBody {
  stem: string;
  state: 'ok' | 'running' | 'empty' | 'expired';
  dir: string;
  removed_at: string | null;
  removed_files: number;
  shots: ScreenshotShot[];
}

export interface ScreenshotsPage {
  schema_version: 1;
  screenshots: ScreenshotsBody | null;
}

export interface ReadScreenshotsOptions {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  runId: string;
  step: string;
  attempt: string;
  nowMs: number;
}

interface Kept {
  sequence: number;
  at: string;
  fromIndex: boolean;
  order: number;
}

function completeLines(text: string): string[] {
  if (text === '') return [];
  const parts = text.split('\n');
  if (!text.endsWith('\n')) parts.pop();
  return parts.filter((line) => line !== '');
}

function insideDir(dirReal: string, name: string): string | undefined {
  if (!SHOT_FILE.test(name)) return undefined;
  const lexical = join(dirReal, name);
  let linked = false;
  try {
    const stat = lstatSync(lexical);
    linked = stat.isSymbolicLink();
    if (!linked && !stat.isFile()) return undefined;
  } catch {
    return undefined;
  }
  let real: string;
  try {
    real = realpathSync(lexical);
  } catch {
    return undefined;
  }
  if (real === dirReal || !isWithinOrSamePath(dirReal, real)) return undefined;
  if (linked) {
    try {
      if (!statSync(real).isFile()) return undefined;
    } catch {
      return undefined;
    }
  }
  return real;
}

function pngSize(path: string): { width: number; height: number } | undefined {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return undefined;
  }
  try {
    const buf = Buffer.alloc(24);
    const got = readSync(fd, buf, 0, 24, 0);
    if (got < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined;
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return undefined;
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width === 0 || height === 0) return undefined;
    return { width, height };
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

function shotsIn(dirReal: string, runId: string, step: string, attempt: string): ScreenshotShot[] {
  let text = '';
  try {
    text = readFileSync(join(dirReal, 'index.ndjson'), 'utf8');
  } catch {
    text = '';
  }
  const kept = new Map<string, Kept>();
  let order = 0;
  for (const line of completeLines(text)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const row = indexLine.safeParse(parsed);
    if (!row.success || row.data.file !== `${row.data.n}.png` || kept.has(row.data.file)) continue;
    const sequence = Number(row.data.n);
    if (!Number.isSafeInteger(sequence)) continue;
    kept.set(row.data.file, { sequence, at: row.data.at, fromIndex: true, order });
    order += 1;
  }
  let names: string[] = [];
  try {
    names = readdirSync(dirReal);
  } catch {
    names = [];
  }
  for (const name of names) {
    if (!SHOT_FILE.test(name) || kept.has(name)) continue;
    const sequence = Number(name.slice(0, -'.png'.length));
    if (!Number.isSafeInteger(sequence)) continue;
    kept.set(name, { sequence, at: '', fromIndex: false, order });
    order += 1;
  }
  const ordered = [...kept.entries()].sort((left, right) =>
    left[1].sequence - right[1].sequence || Number(right[1].fromIndex) - Number(left[1].fromIndex) || left[1].order - right[1].order);
  const shots: ScreenshotShot[] = [];
  for (const [file, meta] of ordered) {
    const real = insideDir(dirReal, file);
    if (real === undefined) continue;
    const size = pngSize(real);
    if (size === undefined) continue;
    let bytes = 0;
    try {
      bytes = statSync(real).size;
    } catch {
      continue;
    }
    shots.push({
      file,
      sequence: meta.sequence,
      at: meta.at,
      bytes,
      width: size.width,
      height: size.height,
      url: `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(step)}/${encodeURIComponent(attempt)}/screenshots/${encodeURIComponent(file)}`,
    });
  }
  return shots;
}

interface Loaded {
  page: ScreenshotsPage;
  dirReal: string | undefined;
}

function pageFor(options: ReadScreenshotsOptions): Loaded {
  const { reader, env, runId, step, attempt, nowMs } = options;
  const attemptNumber = parseAttempt(attempt);
  if (!isSlug(step) || attemptNumber === undefined) {
    return { page: { schema_version: 1, screenshots: null }, dirReal: undefined };
  }
  const run = reader.query('SELECT repo, ticket, ended_at FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) return { page: { schema_version: 1, screenshots: null }, dirReal: undefined };
  const repo = textCell(run.repo);
  const ticket = textCell(run.ticket);
  const artifacts = repo !== null && ticket !== null
    ? openStepArtifacts({ env, repo, ticket, runId }, step, attemptNumber)
    : undefined;
  const stem = artifacts?.stem ?? promptStem(step, attemptNumber);
  const location = artifacts?.screenshots ?? (repo !== null && ticket !== null ? screenshotDir(env, { repo, ticket, runId, stem }) : undefined);
  const relative = location?.relative ?? `runs/${runId}/evidence/screenshots/${stem}`;
  let dirReal: string | undefined;
  if (repo !== null && ticket !== null && isSlug(repo) && isSlug(ticket) && location !== undefined) {
    try {
      const root = realpathSync(runFolderPath(env, repo, ticket));
      const real = realpathSync(location.dir);
      if (real !== root && isWithinOrSamePath(root, real)) dirReal = real;
    } catch {
      dirReal = undefined;
    }
  }
  const shots = dirReal === undefined ? [] : shotsIn(dirReal, runId, step, attempt);
  const stepRow = reader.query(
    'SELECT status FROM steps WHERE run_id = ? AND step = ? AND attempt = ?',
    runId,
    step,
    attemptNumber,
  )[0];
  const running = stepRow !== undefined && String(stepRow.status) === 'running';
  const prefixes = [`evidence/screenshots/${stem}`, `runs/${runId}/evidence/screenshots/${stem}`];
  const cleaned = shots.length === 0
    ? cleanedScreenshotHit(retentionState(reader, runId, nowMs), prefixes)
    : { at: null, files: 0, hit: false };
  const endedAt = textCell(run.ended_at);
  const expired = shots.length === 0 && (cleaned.hit || inspectorAgedOut(endedAt, nowMs));
  let state: ScreenshotsBody['state'];
  if (shots.length > 0) state = running ? 'running' : 'ok';
  else if (expired) state = 'expired';
  else if (running) state = 'running';
  else state = 'empty';
  return {
    page: {
      schema_version: 1,
      screenshots: {
        stem,
        state,
        dir: relative,
        removed_at: state === 'expired' ? cleaned.at : null,
        removed_files: state === 'expired' ? cleaned.files : 0,
        shots,
      },
    },
    dirReal,
  };
}

/** One JSON body. Reads only. */
export function readScreenshots(options: ReadScreenshotsOptions): ScreenshotsPage {
  return pageFor(options).page;
}

/** Absolute PNG path when this name is one of the served shots. */
export function readScreenshotFile(options: ReadScreenshotsOptions & { file: string }): string | undefined {
  if (!SHOT_FILE.test(options.file)) return undefined;
  const loaded = pageFor(options);
  const body = loaded.page.screenshots;
  if (body === null || body.state === 'empty' || body.state === 'expired' || loaded.dirReal === undefined) return undefined;
  if (!body.shots.some((shot) => shot.file === options.file)) return undefined;
  const real = insideDir(loaded.dirReal, options.file);
  if (real === undefined || pngSize(real) === undefined) return undefined;
  return real;
}
