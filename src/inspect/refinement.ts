import { realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { QUESTION_KINDS, readGrill, type Grill } from '../refine/grill.js';
import { openRunFolder } from '../run-folder/folder.js';
import { isSlug } from '../run-folder/path.js';
import { pngSize } from './screenshots.js';
import { textCell } from './sql-cells.js';

/** Read side of flow C for the inspector: what the latest pause saved, and `grill.json` of the run folder. */

interface Decision {
  kind: 'cited' | 'you_decide';
  question: string;
  outcome: string;
  citations: string[];
}

interface Criterion {
  number: number;
  check: string;
  text: string;
  how: string;
}

interface RefinementBody {
  questions: { number: number; kind: string; question: string; recommended: string }[];
  /** Both are null when `grill.json` cannot be read. */
  decisions: Decision[] | null;
  criteria: Criterion[] | null;
  mockup: {
    version_name: string;
    version_id: string;
    file: string;
    /** `url` is null when the file is gone. `width` and `height` are null then, or when it is not a PNG. */
    pngs: { file: string; url: string | null; width: number | null; height: number | null }[];
  } | null;
  approval: { approver: string; client: string; at: string | null } | null;
}

export interface RefinementPage {
  schema_version: 1;
  refinement: RefinementBody | null;
}

interface Options {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  runId: string;
}

function latest<T extends 'mockup_pause' | 'mockup_approved'>(
  reader: EventLogReadOnly,
  runId: string,
  type: T,
): { payload: EventPayload<T>; at: string | null } | undefined {
  const row = reader.query(
    'SELECT payload_json, started_at FROM events WHERE run_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
    runId,
    type,
  )[0];
  if (row === undefined) return undefined;
  try {
    return { payload: readPayload(row, type), at: textCell(row.started_at) };
  } catch {
    return undefined;
  }
}

/** The run's own folder, for a flow C run only. */
export function flowCFolder({ reader, env, runId }: Options) {
  const run = reader.query('SELECT repo, ticket, flow FROM runs WHERE run_id = ?', runId)[0];
  const repo = textCell(run?.repo);
  const ticket = textCell(run?.ticket);
  if (run?.flow !== 'C' || repo === null || ticket === null || !isSlug(repo) || !isSlug(ticket) || !isSlug(runId)) return undefined;
  return openRunFolder(env, { repo, ticket }).run(runId);
}

const cited = (list: Grill['answers'][number]['citations']): string[] => list.map(({ file, line }) => `${file}:${line}`);

function decisionsOf({ answers, defaults }: Grill): Decision[] {
  return [
    ...answers.map((entry): Decision => ({ kind: 'cited', question: entry.question, outcome: entry.answer, citations: cited(entry.citations) })),
    ...defaults.map((entry): Decision => ({ kind: 'you_decide', question: entry.question, outcome: entry.choice, citations: cited(entry.citations) })),
  ];
}

/** Numbered as in `questions.md`: grouped by kind. */
export function numberedQuestions(questions: EventPayload<'mockup_pause'>['questions']): RefinementBody['questions'] {
  return QUESTION_KINDS.flatMap((kind) => questions.filter((entry) => entry.kind === kind))
    .map(({ kind, question, recommended }, index) => ({ number: index + 1, kind, question, recommended }));
}

/** `refinement` is null for an unknown run and for a run of another flow. */
export function readRefinement(options: Options): RefinementPage {
  const { reader, runId } = options;
  const folder = flowCFolder(options);
  if (folder === undefined) return { schema_version: 1, refinement: null };
  const pause = latest(reader, runId, 'mockup_pause')?.payload;
  const approved = latest(reader, runId, 'mockup_approved');
  const grill = readGrill(folder.grill.path);
  const mockup = pause?.mockup ?? null;
  return {
    schema_version: 1,
    refinement: {
      questions: numberedQuestions(pause?.questions ?? []),
      decisions: grill === undefined ? null : decisionsOf(grill),
      criteria: grill?.criteria.map(({ check, text, how }, index) => ({ number: index + 1, check, text, how })) ?? null,
      mockup:
        mockup === null
          ? null
          : {
              version_name: mockup.version_name,
              version_id: mockup.version_id,
              file: basename(mockup.file),
              pngs: mockup.pngs.map((path) => {
                const file = basename(path);
                const real = exportedPng(folder, file);
                const size = real === undefined ? undefined : pngSize(real);
                return {
                  file,
                  url: real === undefined ? null : `/api/runs/${encodeURIComponent(runId)}/refinement/png/${encodeURIComponent(file)}`,
                  width: size?.width ?? null,
                  height: size?.height ?? null,
                };
              }),
            },
      approval: approved === undefined ? null : { approver: approved.payload.approver, client: approved.payload.client, at: approved.at },
    },
  };
}

/** Absolute path of `file` in the export folder, when it really lies inside the run folder. */
export function exportedPng(folder: NonNullable<ReturnType<typeof flowCFolder>>, file: string): string | undefined {
  try {
    const root = realpathSync(folder.path);
    const real = realpathSync(join(folder.figcraft.exportDir, file));
    return isWithinOrSamePath(root, real) ? real : undefined;
  } catch {
    return undefined;
  }
}

/** Absolute path of an exported PNG named by the latest pause, when it really lies inside the run folder. */
export function readRefinementPng(options: Options & { file: string }): string | undefined {
  const folder = flowCFolder(options);
  if (folder === undefined) return undefined;
  const pngs = latest(options.reader, options.runId, 'mockup_pause')?.payload.mockup?.pngs ?? [];
  if (!pngs.some((path) => basename(path) === options.file)) return undefined;
  return exportedPng(folder, options.file);
}

/** The run list's line for a flow C run that is paused, being revised or approved. Null for any other status. */
export function refinementLine(status: string | null, events: readonly Record<string, SQLOutputValue>[]): string | null {
  if (status !== 'awaiting_mockup_approval' && status !== 'changes_requested' && status !== 'approved') return null;
  const row = events.filter((event) => event.type === 'mockup_pause').at(-1);
  let version: string | null = null;
  try {
    const name = row === undefined ? undefined : readPayload(row, 'mockup_pause').mockup?.version_name;
    version = name ?? null;
  } catch {
    version = null;
  }
  if (status === 'awaiting_mockup_approval') return ['paused', '0 tokens', ...(version === null ? [] : [version])].join(' \u00b7 ');
  if (status === 'approved') {
    const short = /v\d+$/.exec(version ?? '')?.[0];
    return short === undefined ? 'approved \u00b7 ready for plan' : `mockup ${short} approved \u00b7 ready for plan`;
  }
  if (version === null) return 'revising';
  const exported = events.filter((event) => event.type === 'mockup_exported').length;
  return `revising mockup \u00b7 next version v${exported + 1}`;
}
