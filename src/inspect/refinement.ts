import { readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { QUESTION_KINDS } from '../refine/grill.js';
import { openRunFolder } from '../run-folder/folder.js';
import { isSlug } from '../run-folder/path.js';
import { textCell } from './sql-cells.js';

/** Read side of flow C for the inspector: what the latest pause saved, and the two documents of the run folder. */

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
  questions: { number: number; question: string; recommended: string }[];
  /** Null when the file cannot be read. */
  decisions: Decision[] | null;
  criteria: Criterion[] | null;
  mockup: {
    version_name: string;
    version_id: string;
    file: string;
    pngs: { file: string; url: string }[];
    pdfs: string[];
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
function folderOf({ reader, env, runId }: Options) {
  const run = reader.query('SELECT repo, ticket, flow FROM runs WHERE run_id = ?', runId)[0];
  const repo = textCell(run?.repo);
  const ticket = textCell(run?.ticket);
  if (run?.flow !== 'C' || repo === null || ticket === null || !isSlug(repo) || !isSlug(ticket) || !isSlug(runId)) return undefined;
  return openRunFolder(env, { repo, ticket }).run(runId);
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** The numbered lines of one `## title` section, without the number. */
function numbered(markdown: string, title: string): string[] {
  const section = markdown.split(/^## /m).find((part) => part.startsWith(`${title}\n`)) ?? '';
  return section.split('\n').flatMap((line) => /^\d+\. (.*)$/.exec(line)?.[1] ?? []);
}

const citations = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');

/** Parses what `renderDecisions` writes. A line of another shape is kept whole as the question. */
function decisionsOf(markdown: string): Decision[] {
  const cited = numbered(markdown, 'Answered from the repo').map((line): Decision => {
    const found = /^(.*?) Answer: (.*) Evidence: (.*)$/.exec(line);
    return { kind: 'cited', question: found?.[1] ?? line, outcome: found?.[2] ?? '', citations: citations(found?.[3] ?? '') };
  });
  const chosen = numbered(markdown, 'You Decide').map((line): Decision => {
    const found = /^(.*?) Default: (.*) Precedent: (.*) Undo: .*$/.exec(line);
    return { kind: 'you_decide', question: found?.[1] ?? line, outcome: found?.[2] ?? '', citations: citations(found?.[3] ?? '') };
  });
  return [...cited, ...chosen];
}

/** Parses what `renderRefinedAcs` writes. */
function criteriaOf(markdown: string): Criterion[] {
  return numbered(markdown, 'Acceptance criteria').map((line, index) => {
    const found = /^\[(\w+)\] (.*?) Check: (.*)$/.exec(line);
    return { number: index + 1, check: found?.[1] ?? '', text: found?.[2] ?? line, how: found?.[3] ?? '' };
  });
}

/** `refinement` is null for an unknown run and for a run of another flow. */
export function readRefinement(options: Options): RefinementPage {
  const { reader, runId } = options;
  const folder = folderOf(options);
  if (folder === undefined) return { schema_version: 1, refinement: null };
  const pause = latest(reader, runId, 'mockup_pause')?.payload;
  const approved = latest(reader, runId, 'mockup_approved');
  const decisions = readText(folder.decisions.path);
  const criteria = readText(folder.refinedAcs.path);
  // Numbered as in `questions.md`: grouped by kind.
  const questions = QUESTION_KINDS.flatMap((kind) => pause?.questions.filter((entry) => entry.kind === kind) ?? []);
  const mockup = pause?.mockup ?? null;
  return {
    schema_version: 1,
    refinement: {
      questions: questions.map(({ question, recommended }, index) => ({ number: index + 1, question, recommended })),
      decisions: decisions === null ? null : decisionsOf(decisions),
      criteria: criteria === null ? null : criteriaOf(criteria),
      mockup:
        mockup === null
          ? null
          : {
              version_name: mockup.version_name,
              version_id: mockup.version_id,
              file: basename(mockup.file),
              pngs: mockup.pngs.map((path) => ({
                file: basename(path),
                url: `/api/runs/${encodeURIComponent(runId)}/refinement/png/${encodeURIComponent(basename(path))}`,
              })),
              pdfs: mockup.pdfs.map((path) => basename(path)),
            },
      approval: approved === undefined ? null : { approver: approved.payload.approver, client: approved.payload.client, at: approved.at },
    },
  };
}

/** Absolute path of an exported PNG named by the latest pause, when it really lies inside the run folder. */
export function readRefinementPng(options: Options & { file: string }): string | undefined {
  const folder = folderOf(options);
  if (folder === undefined) return undefined;
  const pngs = latest(options.reader, options.runId, 'mockup_pause')?.payload.mockup?.pngs ?? [];
  if (!pngs.some((path) => basename(path) === options.file)) return undefined;
  try {
    const root = realpathSync(folder.path);
    const real = realpathSync(join(folder.figcraft.exportDir, options.file));
    return isWithinOrSamePath(root, real) ? real : undefined;
  } catch {
    return undefined;
  }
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
