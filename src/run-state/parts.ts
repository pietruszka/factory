import type { SQLOutputValue } from 'node:sqlite';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, readPresentPayload, readTolerantPayload, type EventPayload } from '../event-log/payloads.js';
import type { ApprovedPlan } from './approved-plan.js';

/** The part a run works on. `id` and `startedAt` are those of its `part_started` event, so what came before belongs to an earlier part. */
export interface CurrentPart extends EventPayload<'part_started'> {
  id: number;
  startedAt: string;
}

/** The part whose `part_started` event is the latest. Undefined for a plan with one part, and before the build starts. */
export function currentPart(reader: EventLogReadOnly, runId: string): CurrentPart | undefined {
  const row = reader.query("SELECT id, started_at, payload_json FROM events WHERE run_id = ? AND type = 'part_started' ORDER BY id DESC LIMIT 1", runId)[0];
  return row === undefined ? undefined : { ...readPayload(row, 'part_started'), id: Number(row.id), startedAt: String(row.started_at) };
}

export interface BuiltPart extends EventPayload<'part_started'> {
  /** Undefined until the part is committed. */
  commit: string | undefined;
  /** The events of this part have an id above `from` and below `until`. */
  from: number;
  until: number;
}

type EventRow = Record<string, SQLOutputValue>;
/** `readPayload` refuses a damaged event. `readTolerantPayload` leaves it out. */
type ReadPayload = typeof readPayload | typeof readTolerantPayload;

/** `builtParts` over the events of one run in id order. */
export function builtPartsOf(rows: readonly EventRow[], read: ReadPayload): BuiltPart[] {
  const parts: BuiltPart[] = [];
  for (const row of rows) {
    const last = parts.at(-1);
    if (row.type === 'part_started') {
      const started = read(row, 'part_started');
      if (started === undefined) continue;
      if (last !== undefined) last.until = Number(row.id);
      parts.push({ ...started, commit: undefined, from: Number(row.id), until: Number.MAX_SAFE_INTEGER });
    } else if (row.type === 'part_committed' && last !== undefined) {
      last.commit = read(row, 'part_committed')?.commit;
    }
  }
  return parts;
}

/** The parts the run has started, in build order. Empty for a plan with one part. */
export function builtParts(reader: EventLogReadOnly, runId: string): BuiltPart[] {
  return builtPartsOf(
    reader.query("SELECT id, type, payload_json FROM events WHERE run_id = ? AND type IN ('part_started', 'part_committed') ORDER BY id", runId),
    readPayload,
  );
}

/** A saved draft pull request. `merged_at` is absent while factory does not know of a merge. */
export type SavedDraft = EventPayload<'draft_pr'> & { merged_at?: string };

interface SavedDrafts {
  /** The latest one per part, in the order they opened. */
  drafts: SavedDraft[];
  /** Whether every part has one. */
  complete: boolean;
}

/** `draftPrs` over the events of one run in id order. */
export function draftPrsOf(rows: readonly EventRow[], read: typeof readPresentPayload | typeof readTolerantPayload): SavedDrafts {
  const byPart = new Map<number, SavedDraft>();
  const merged = new Map<number, string>();
  let total = 1;
  for (const row of rows) {
    if (row.type === 'part_started') total = read(row, 'part_started')?.total ?? total;
    const draft = row.type === 'draft_pr' ? read(row, 'draft_pr') : undefined;
    if (draft !== undefined) byPart.set(draft.part ?? 1, draft);
    const merge = row.type === 'pr_merged' ? read(row, 'pr_merged') : undefined;
    if (merge !== undefined) merged.set(merge.number, merge.merged_at);
  }
  const drafts = [...byPart.values()].map((draft): SavedDraft => {
    const mergedAt = merged.get(draft.number);
    return mergedAt === undefined ? draft : { ...draft, merged_at: mergedAt };
  });
  return { drafts, complete: byPart.size >= total };
}

/** The saved draft pull requests of a run. */
export function draftPrs(reader: EventLogReadOnly, runId: string): SavedDrafts {
  return draftPrsOf(
    reader.query("SELECT type, payload_json FROM events WHERE run_id = ? AND type IN ('part_started', 'draft_pr', 'pr_merged') ORDER BY id", runId),
    readPresentPayload,
  );
}

/** Whether the pull requests are linked, from the `number` of the `pr_stack` event. */
export const stackText = (stack: number | null): string =>
  stack === null
    ? 'They are not linked as a stack, because the code host has no stacks for this repository. Each one targets the branch of the one before it.'
    : `They are linked as stack ${stack}.`;

/** `part 2 of 3 (Delete a todo)` */
export const partText = ({ part, total, title }: Pick<CurrentPart, 'part' | 'total' | 'title'>): string => `part ${part} of ${total} (${title})`;

/** The plan with only the paths and checks of `part`. The whole plan when there is no part. */
export function planOfPart<P extends Pick<ApprovedPlan, 'allowedPaths' | 'checks' | 'parts'>>(plan: P, part: CurrentPart | undefined): P {
  const own = part === undefined ? undefined : plan.parts[part.part - 1];
  if (own === undefined) return plan;
  return { ...plan, allowedPaths: own.allowed_paths, checks: plan.checks.filter(({ ac }) => own.criteria.includes(ac)) };
}
