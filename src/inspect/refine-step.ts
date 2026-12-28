import { statSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
import { readGrill, type Grill } from '../refine/grill.js';
import { promptStem } from '../run-folder/prompts.js';
import { readText } from './read-text.js';
import { exportedPng, flowCFolder, numberedQuestions } from './refinement.js';
import { pngSize } from './screenshots.js';
import { textCell, wholeNumber } from './sql-cells.js';

/** Read side of the flow C step pages: `grill`, `grill-v<N>`, `mockup-v<N>` and `mockup-v<N>-fix<K>`. */

const GRILL = /^grill(?:-v([1-9]\d*))?$/;
const MOCKUP = /^mockup-v([1-9]\d*)(?:-fix([1-9]\d*))?$/;

// The words of the saved prompts, from `step-runner.ts`, `mockup-approval.ts`, `refine.ts` and `mockup.ts`.
const RETRY = '\n\nYour previous reply could not be parsed: ';
const RETRY_END = /\nReply again with valid JSON only\.\s*$/;
const REVISION = '\nA person reviewed the last version and asks for these changes:\n';
const COMMENTS = '\nComments on the mockup, as JSON: ';
const OVERLAPS = '\nYour last drawing had overlapping layers. Fix them:\n';
const PROMPT_END = '\nReply with JSON only:\n';

interface GrillOutputs {
  /** `replaced`: a later grill wrote `grill.json`, so this step's reply is gone. */
  gap: 'missing' | 'replaced' | null;
  replaced_by: { step: string; attempt: number } | null;
  sent_back: boolean;
  /** This attempt and the ones before it. `problems` is why the next attempt was asked for. */
  attempts: { attempt: number; status: string; exit_reason: string | null; problems: string | null }[];
  answers: { question: string; answer: string; citations: string[] }[];
  defaults: { question: string; choice: string; undo: string; citations: string[] }[];
  questions: { number: number; kind: string; question: string; recommended: string }[];
  criteria: { number: number; check: string; text: string; how: string }[];
}

interface MockupPng {
  file: string;
  /** Null when the file is not on disk. */
  url: string | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
}

interface Answering {
  note: string | null;
  /** Null when the saved comments cannot be read. */
  comments: number | null;
  /** What a fix drawing was sent. Null on a first drawing, and when the prompt does not hold the lines. */
  overlaps: string[] | null;
}

interface MockupOutputs {
  gap: 'sent_back' | 'not_exported' | 'malformed' | null;
  sent_back_to: string | null;
  version_name: string | null;
  pngs: MockupPng[];
  /** Null when the saved prompt cannot supply it. */
  answering: Answering | null;
  /** The drawings of this version in order. The last one was exported. `overlaps` is null when no prompt names them. */
  drawings: { step: string; overlaps: number | null; sent_back_to: string | null }[];
}

interface Options {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  runId: string;
  step: string;
  attempt: number;
}

interface Row {
  step: string;
  attempt: number;
  status: string;
  exit_reason: string | null;
  started_at: string;
  ended_at: string;
  version: number;
  fix: number;
}

/** The attempts of the steps `pattern` names, in the order they started. */
function rowsOf({ reader, runId }: Options, pattern: RegExp): Row[] {
  return reader.query('SELECT step, attempt, status, exit_reason, started_at, ended_at FROM steps WHERE run_id = ?', runId).flatMap((row): Row[] => {
    const step = textCell(row.step) ?? '';
    const match = pattern.exec(step);
    const attempt = wholeNumber(row.attempt);
    if (match === null || attempt === null) return [];
    return [{
      step,
      attempt,
      status: textCell(row.status) ?? '',
      exit_reason: textCell(row.exit_reason),
      started_at: textCell(row.started_at) ?? '',
      ended_at: textCell(row.ended_at) ?? '',
      version: Number(match[1] ?? 1),
      fix: Number(match[2] ?? 0),
    }];
  }).sort((a, b) => a.started_at.localeCompare(b.started_at) || a.version - b.version || a.fix - b.fix || a.attempt - b.attempt);
}

function promptOf(options: Options, step: string, attempt: number): string | undefined {
  const folder = flowCFolder(options);
  return folder === undefined ? undefined : readText(join(folder.path, 'prompts', `${promptStem(step, attempt)}.md`));
}

const cited = (list: Grill['answers'][number]['citations']): string[] => list.map(({ file, line }) => `${file}:${line}`);

/** The attempt whose reply `grill.json` holds. A cap can stop the run after a clean grill, and then it wrote no file. */
function storedGrill(options: Options, grills: readonly Row[]): Row | undefined {
  const pauses = options.reader.query("SELECT 1 FROM events WHERE run_id = ? AND type = 'mockup_pause'", options.runId).length;
  const drawings = rowsOf(options, MOCKUP);
  return grills.filter((row) => row.status === 'done'
    && (row.version <= pauses || drawings.some((drawing) => drawing.started_at >= row.ended_at))).at(-1);
}

/** Null for a step that is not a grill. */
export function grillOutputs(options: Options): GrillOutputs | null {
  const { step, attempt } = options;
  if (!GRILL.test(step)) return null;
  const grills = rowsOf(options, GRILL);
  const isThis = (row: Row): boolean => row.step === step && row.attempt === attempt;
  const stored = storedGrill(options, grills);
  const attempts = grills.filter((row) => row.step === step && row.attempt <= attempt).map((row) => {
    const next = row.attempt < attempt ? promptOf(options, step, row.attempt + 1) : undefined;
    const start = next?.lastIndexOf(RETRY) ?? -1;
    const problems = next === undefined || start < 0 ? null : next.slice(start + RETRY.length).replace(RETRY_END, '');
    return { attempt: row.attempt, status: row.status, exit_reason: row.exit_reason, problems };
  });
  const replaced = stored !== undefined && !isThis(stored) && grills.indexOf(stored) > grills.findIndex(isThis);
  const folder = flowCFolder(options);
  const grill = folder === undefined || stored === undefined || !isThis(stored) ? undefined : readGrill(folder.grill.path);
  return {
    gap: grill !== undefined ? null : replaced ? 'replaced' : 'missing',
    replaced_by: replaced ? { step: stored.step, attempt: stored.attempt } : null,
    // A resumed run also starts a new attempt after a malformed one. That prompt names no problems.
    sent_back: attempts.some((row) => row.attempt === attempt - 1 && row.exit_reason === 'malformed')
      && promptOf(options, step, attempt)?.includes(RETRY) !== false,
    attempts,
    answers: grill?.answers.map(({ question, answer, citations }) => ({ question, answer, citations: cited(citations) })) ?? [],
    defaults: grill?.defaults.map(({ question, choice, undo, citations }) => ({ question, choice, undo, citations: cited(citations) })) ?? [],
    questions: numberedQuestions(grill?.questions ?? []),
    criteria: grill?.criteria.map(({ check, text, how }, index) => ({ number: index + 1, check, text, how })) ?? [],
  };
}

function commentCount(json: string | undefined): number | null {
  if (json === undefined) return 0;
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return null;
  }
}

/** What the prompt of a drawing asked for. Null when it is missing, or when a revision's prompt has no request in it. */
function answeringOf(options: Options, row: Row): Answering | null {
  const prompt = promptOf(options, row.step, row.attempt);
  const end = prompt?.lastIndexOf(PROMPT_END) ?? -1;
  if (prompt === undefined || end < 0) return null;
  const sent = prompt.slice(0, end);
  const fixAt = row.fix === 0 ? -1 : sent.lastIndexOf(OVERLAPS);
  const overlaps = fixAt < 0 ? null : sent.slice(fixAt + OVERLAPS.length).split('\n');
  const asked = fixAt < 0 ? sent : sent.slice(0, fixAt);
  const revisionAt = asked.indexOf(REVISION);
  if (revisionAt < 0) return row.version === 1 ? { note: null, comments: 0, overlaps } : null;
  // Keeps the newline before the feedback, so both markers match at a line start.
  const feedback = asked.slice(revisionAt + REVISION.length - 1);
  const commentsAt = feedback.lastIndexOf(COMMENTS);
  const note = commentsAt < 0 ? feedback : feedback.slice(0, commentsAt);
  return {
    note: note.startsWith('\nNote: ') ? note.slice('\nNote: '.length) : null,
    comments: commentCount(commentsAt < 0 ? undefined : feedback.slice(commentsAt + COMMENTS.length)),
    overlaps,
  };
}

/** The version's own event: factory numbers a version by the `mockup_exported` events before it. */
function exportOf({ reader, runId }: Options, version: number): EventPayload<'mockup_exported'> | 'malformed' | undefined {
  const row = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'mockup_exported' ORDER BY id", runId)[version - 1];
  if (row === undefined) return undefined;
  try {
    return readPayload(row, 'mockup_exported');
  } catch {
    return 'malformed';
  }
}

/** Null for a step that is not a mockup drawing. */
export function mockupOutputs(options: Options): MockupOutputs | null {
  const { runId, step, attempt } = options;
  const match = MOCKUP.exec(step);
  if (match === null) return null;
  const version = Number(match[1]);
  const rows = rowsOf(options, MOCKUP).filter((row) => row.version === version);
  const done = rows.filter((row) => row.status === 'done');
  const isThis = (row: Row): boolean => row.step === step && row.attempt === attempt;
  const next = rows.slice(rows.findIndex(isThis) + 1).find((row) => row.step !== step);
  const sentBackTo = next !== undefined && next.fix === Number(match[2] ?? 0) + 1 ? next.step : null;
  const none: MockupOutputs = { gap: 'not_exported', sent_back_to: null, version_name: null, pngs: [], answering: null, drawings: [] };
  const last = done.at(-1);
  const exported = exportOf(options, version);
  // The export ends the version, so the drawing that made it is the last one.
  if (exported === undefined || last === undefined || !isThis(last)) {
    return sentBackTo === null ? none : { ...none, gap: 'sent_back', sent_back_to: sentBackTo };
  }
  if (exported === 'malformed') return { ...none, gap: 'malformed' };
  // A run that stopped and was resumed draws the version again from its first step.
  const round = done.slice(done.map((row) => row.fix).lastIndexOf(0));
  const folder = flowCFolder(options);
  return {
    gap: null,
    sent_back_to: null,
    version_name: exported.version_name,
    pngs: exported.pngs.map((path): MockupPng => {
      const file = basename(path);
      const real = folder === undefined ? undefined : exportedPng(folder, file);
      if (real === undefined) return { file, url: null, bytes: null, width: null, height: null };
      const size = pngSize(real);
      return {
        file,
        url: `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(step)}/${attempt}/mockups/${encodeURIComponent(file)}`,
        bytes: statSync(real, { throwIfNoEntry: false })?.size ?? null,
        width: size?.width ?? null,
        height: size?.height ?? null,
      };
    }),
    answering: answeringOf(options, last),
    drawings: round.map((row, index) => {
      const redrawn = round[index + 1];
      return redrawn === undefined
        ? { step: row.step, overlaps: 0, sent_back_to: null }
        : { step: row.step, overlaps: answeringOf(options, redrawn)?.overlaps?.length ?? null, sent_back_to: redrawn.step };
    }),
  };
}

/** Absolute path of a PNG this drawing exported, when it really lies inside the run folder. */
export function readMockupPng(options: Options & { file: string }): string | undefined {
  const folder = flowCFolder(options);
  if (folder === undefined || !mockupOutputs(options)?.pngs.some((png) => png.file === options.file)) return undefined;
  return exportedPng(folder, options.file);
}
