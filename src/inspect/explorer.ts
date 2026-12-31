import { existsSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { openRunHistory } from '../event-log/history.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readTolerantPayload, type EventPayload } from '../event-log/payloads.js';
import { isPhase } from '../event-log/schema.js';
import { stepName } from '../event-log/step-id.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { LIMIT_REACHED, readExploreProgress, SKIPPED, type ExploreCheck, type ExploreProgress, type ExploreRecording } from '../run/explore-progress.js';
import { openRunFolder } from '../run-folder/folder.js';
import { folderOf } from '../run-folder/step-artifacts.js';
import { textCell, wholeNumber } from './sql-cells.js';
import { planOf } from './step.js';

const STEP = stepName('explore', 1);

type Verdict = EventPayload<'explorer'>['verdicts'][number];

/**
 * `outdated`: the code was reviewed again after the last check, and the new check has not started.
 * `failed`: the run stopped without a result of the explorer, whatever stopped it.
 */
type ExplorerState = 'running' | 'finished' | 'limit' | 'skipped' | 'login' | 'failed' | 'outdated';

interface ExplorerFile {
  /** Relative to `runs/<runId>/`. */
  path: string;
  /** Null when the file is gone, or is not a file of this run folder. */
  bytes: number | null;
}

interface ExplorerCriterion {
  ac: number;
  text: string;
  verdict: Verdict['verdict'] | null;
  note: string;
  /** False when Factory filled in the verdict, because of a limit or `--skip-explorer`. */
  own: boolean;
}

interface ExplorerAttempt {
  attempt: number;
  status: string;
  exit_reason: string | null;
  failure: string | null;
  no_video: ExploreRecording['no_video'];
  video: (ExplorerFile & { url: string }) | null;
  trace: ExplorerFile | null;
}

interface ExplorerBody {
  state: ExplorerState;
  /** Why the explorer did not run, or did not go on. */
  skipped: string | null;
  /** What the stopped run asks for. */
  next: string | null;
  /** The address that the explorer opened first. */
  url: string | null;
  criteria: ExplorerCriterion[];
  /** `none`: no check of this run saved anything that still counts. */
  progress: 'ok' | 'missing' | 'invalid' | 'none';
  check: ExploreCheck | null;
  steps_file: ExplorerFile | null;
  attempts: ExplorerAttempt[];
  actions: ExploreProgress['actions'];
}

export interface ExplorerPage {
  schema_version: 1;
  explorer: ExplorerBody | null;
}

interface ReadExplorerOptions {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  runId: string;
}

/** The run folder of `runId` and the ids it is opened with, or undefined when there is none. */
function openFolder({ reader, env, runId }: ReadExplorerOptions) {
  const row = reader.query('SELECT repo, ticket FROM runs WHERE run_id = ?', runId)[0];
  const repo = textCell(row?.repo);
  const ticket = textCell(row?.ticket);
  if (repo === null || ticket === null || folderOf(env, repo, ticket) === undefined) return undefined;
  return { repo, ticket, folder: openRunFolder(env, { repo, ticket }).run(runId) };
}

/** The real path of a saved file. Undefined when it is gone or leads out of the run folder. */
function fileInside(root: string, path: string): string | undefined {
  try {
    const real = realpathSync(join(root, path));
    return isWithinOrSamePath(realpathSync(root), real) && statSync(real).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

function fileOf(root: string, path: string): ExplorerFile {
  const real = fileInside(root, path);
  return { path, bytes: real === undefined ? null : statSync(real).size };
}

/** The attempts of `explore-1`, and whether a review started after the last of them. */
function stepRows(reader: EventLogReadOnly, runId: string) {
  const rows = reader.query('SELECT step, attempt, status, exit_reason, started_at FROM steps WHERE run_id = ? ORDER BY rowid', runId);
  const attempts = rows.filter((row) => row.step === STEP);
  const last = attempts.at(-1);
  // The clock can be set back, the order of the rows cannot.
  const reviewed = last !== undefined && rows.slice(rows.indexOf(last)).some((row) => String(row.step).startsWith('review-'));
  return { attempts, last, reviewed };
}

/** Whether the run went on to the draft PR after its last review, which `--from opening_pr` does without an `explorer` event. */
function passedOver({ reader, runId }: ReadExplorerOptions): boolean {
  const review = Number(openRunHistory(reader, runId).latestReview()?.id ?? 0);
  return reader.query("SELECT id FROM events WHERE run_id = ? AND type = 'run_status' AND status = 'opening_pr' AND id > ? LIMIT 1", runId, review).length > 0;
}

/** The `explorer` event, unless a later review or a later attempt replaced it. */
function currentEvent({ reader, runId }: ReadExplorerOptions, last: ReturnType<typeof stepRows>['last']) {
  const row = reader.query("SELECT id, attempt, started_at, payload_json FROM events WHERE run_id = ? AND type = 'explorer' ORDER BY id DESC LIMIT 1", runId)[0];
  if (row === undefined || Number(openRunHistory(reader, runId).latestReview()?.id ?? 0) > Number(row.id)) return undefined;
  const replaced = last !== undefined && (row.attempt === null ? String(last.started_at) > String(row.started_at) : wholeNumber(row.attempt) !== wholeNumber(last.attempt));
  return replaced ? undefined : readTolerantPayload(row, 'explorer');
}

const PASSED_OVER = 'The run went on to the draft PR without a result of the explorer.';

const same = (verdict: Verdict, filled: typeof LIMIT_REACHED | typeof SKIPPED): boolean => verdict.verdict === filled.verdict && verdict.note === filled.note;

/** What the explorer checked and saved, from the event log and `explore/steps.json`. Null when the run never got to it. Reads only. */
export function readExplorer(options: ReadExplorerOptions): ExplorerPage {
  const { reader, env, runId } = options;
  const opened = openFolder(options);
  const { attempts: rows, last, reviewed } = stepRows(reader, runId);
  const event = currentEvent(options, last);
  if (opened === undefined || (event === undefined && last === undefined)) return { schema_version: 1, explorer: null };
  const { repo, ticket, folder } = opened;
  const status = textCell(reader.query('SELECT status FROM runs WHERE run_id = ?', runId)[0]?.status);
  // A run that was skipped for its files saved nothing, so what is on disk is from an earlier check.
  const counts = event === undefined ? !reviewed : event.skipped === undefined;
  const secrets = collectSecretValues(env);
  const saved = counts ? readExploreProgress(folder.explore.steps) : undefined;
  const progress = ((): ExplorerBody['progress'] => {
    if (!counts) return 'none';
    if (saved !== undefined) return 'ok';
    return existsSync(folder.explore.steps) ? 'invalid' : 'missing';
  })();
  const verdicts = event?.verdicts ?? saved?.verdicts ?? [];
  const checkedBy = new Set(saved?.verdicts.map(({ ac }) => ac));
  const own = (verdict: Verdict): boolean => checkedBy.has(verdict.ac) || !(same(verdict, LIMIT_REACHED) || same(verdict, SKIPPED));
  const plan = planOf(env, repo, ticket, runId).rows;
  const criteria = [...plan, ...verdicts.filter(({ ac }) => !plan.some((row) => row.ac === ac)).map(({ ac }) => ({ ac, text: '' }))].map(({ ac, text }) => {
    const verdict = verdicts.find((entry) => entry.ac === ac);
    return { ac, text, verdict: verdict?.verdict ?? null, note: verdict === undefined ? '' : redactText(verdict.note, secrets), own: verdict !== undefined && own(verdict) };
  });

  const filled = verdicts.filter((verdict) => !own(verdict));
  const skipped = event?.skipped ?? (event !== undefined && filled.some((verdict) => same(verdict, SKIPPED)) ? SKIPPED.note : event === undefined && passedOver(options) ? PASSED_OVER : null);
  const state = ((): ExplorerState => {
    if (skipped !== null) return 'skipped';
    if (event !== undefined) return filled.length > 0 ? 'limit' : 'finished';
    if (reviewed) return 'outdated';
    if (status !== null && isPhase(status)) return 'running';
    // A cap can stop the run between the last verdict and the event.
    if (last?.status === 'done' && criteria.length > 0 && criteria.every(({ verdict }) => verdict !== null)) return 'finished';
    if (status === 'needs_human' && last?.status === 'done' && saved?.check.limit_hit != null) return 'limit';
    const wait = reader.query("SELECT id, started_at FROM events WHERE run_id = ? AND type = 'login_wait' ORDER BY id DESC LIMIT 1", runId)[0];
    // The attempt that asked for a login ended well, and a later attempt starts after the wait.
    const waits = status === 'needs_human' && last?.status === 'done' && wait !== undefined && String(wait.started_at) >= String(last.started_at)
      // A resume closes the login window, also when it stops again before a new attempt.
      && reader.query("SELECT id FROM events WHERE run_id = ? AND type = 'resumed' AND id > ? LIMIT 1", runId, Number(wait.id)).length === 0;
    return waits ? 'login' : 'failed';
  })();

  const recorded = saved?.recordings ?? [];
  // After a new review, an attempt counts only when the new check saved something about it.
  const firstAttempt = Math.min(...[...recorded, ...(saved?.actions ?? [])].map(({ attempt }) => attempt), reviewed ? Infinity : Number(last?.attempt));
  const attempts = !counts ? [] : rows.filter((row) => Number(row.attempt) >= firstAttempt).map((row): ExplorerAttempt => {
    const attempt = Number(row.attempt);
    const entry = recorded.find((candidate) => candidate.attempt === attempt);
    return {
      attempt,
      status: String(row.status),
      exit_reason: textCell(row.exit_reason),
      failure: entry?.failure ?? null,
      no_video: entry?.no_video ?? null,
      video: entry === undefined || entry.video === null ? null : { ...fileOf(folder.path, entry.video), url: `/api/runs/${encodeURIComponent(runId)}/explorer/video/${attempt}` },
      trace: entry === undefined || entry.trace === null ? null : fileOf(folder.path, entry.trace),
    };
  });
  const actions = (saved?.actions ?? []).map((action) => ({ ...action, ...(action.title !== undefined && { title: redactText(action.title, secrets) }), action: redactText(action.action, secrets), ...(action.target !== undefined && { target: redactText(action.target, secrets) }), result: redactText(action.result, secrets) }));
  return {
    schema_version: 1,
    explorer: {
      state,
      skipped,
      next: state === 'login' || state === 'failed' || state === 'limit' ? readTolerantPayload(openRunHistory(reader, runId).latestStop(String(status)), 'run_stop')?.next ?? null : null,
      url: actions.find(({ action }) => action.startsWith('navigate '))?.action.slice('navigate '.length) ?? null,
      criteria,
      progress,
      check: saved?.check ?? null,
      steps_file: progress === 'ok' || progress === 'invalid' ? fileOf(folder.path, 'explore/steps.json') : null,
      attempts,
      actions,
    },
  };
}

/** The absolute path of the video that `explore/steps.json` names for this attempt. Undefined when there is none inside the run folder. */
export function readExplorerVideo(options: ReadExplorerOptions & { attempt: number }): string | undefined {
  const folder = openFolder(options)?.folder;
  if (folder === undefined) return undefined;
  const video = readExploreProgress(folder.explore.steps)?.recordings.find(({ attempt }) => attempt === options.attempt)?.video;
  return video === null || video === undefined ? undefined : fileInside(folder.path, video);
}
