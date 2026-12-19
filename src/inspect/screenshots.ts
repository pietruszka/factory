import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { isSlug, runFolderPath } from '../run-folder/path.js';
import { promptStem } from '../run-folder/prompts.js';
import { screenshotDir } from '../run-folder/screenshots.js';

const ATTEMPT = /^[1-9]\d*$/;
const SHOT_FILE = /^\d{2,}\.png$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Inclusive, matching `promptGap` in `src/inspect/step.ts`. `factory clean` deletes only after a strict 30 days. */
const PROMPT_EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;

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

function cell(value: SQLOutputValue | undefined): string | null {
  const parsed = z.string().min(1).safeParse(value);
  return parsed.success ? parsed.data : null;
}

function completeLines(text: string): string[] {
  if (text === '') return [];
  const parts = text.split('\n');
  if (!text.endsWith('\n')) parts.pop();
  return parts.filter((line) => line !== '');
}

function covers(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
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

interface Cleaned {
  at: string | null;
  files: number;
  hit: boolean;
}

function retentionOf(reader: EventLogReadOnly, runId: string, prefixes: readonly string[]): Cleaned {
  const rows = reader.query(
    `SELECT payload_json, started_at FROM events WHERE run_id = ? AND type = 'retention_cleaned' ORDER BY id`,
    runId,
  );
  let at: string | null = null;
  let files = 0;
  let hit = false;
  for (const row of rows) {
    let paths: string[];
    try {
      paths = [...readPayload(row, 'retention_cleaned').paths];
    } catch {
      continue;
    }
    const matched = paths.filter((path) => prefixes.some((prefix) => covers(path, prefix)));
    if (matched.length === 0) continue;
    hit = true;
    const started = cell(row.started_at);
    if (started !== null) at = started;
    files += matched.filter((path) => path.endsWith('.png')).length;
  }
  return { at, files, hit };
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
  const attemptNumber = Number(attempt);
  if (!isSlug(step) || !ATTEMPT.test(attempt) || !Number.isSafeInteger(attemptNumber)) {
    return { page: { schema_version: 1, screenshots: null }, dirReal: undefined };
  }
  const run = reader.query('SELECT repo, ticket, ended_at FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) return { page: { schema_version: 1, screenshots: null }, dirReal: undefined };
  const stem = promptStem(step, attemptNumber);
  const repo = cell(run.repo);
  const ticket = cell(run.ticket);
  const location = repo !== null && ticket !== null ? screenshotDir(env, { repo, ticket, runId, stem }) : undefined;
  const relative = location?.relative ?? `evidence/screenshots/${stem}`;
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
  const cleaned = shots.length === 0 ? retentionOf(reader, runId, prefixes) : { at: null, files: 0, hit: false };
  const endedAt = cell(run.ended_at);
  const age = endedAt === null ? Number.NaN : nowMs - Date.parse(endedAt);
  const expired = shots.length === 0 && (cleaned.hit || (Number.isFinite(age) && age >= PROMPT_EXPIRE_MS));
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
