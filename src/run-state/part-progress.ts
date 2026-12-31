import type { SQLOutputValue } from 'node:sqlite';

import { readTolerantPayload, type EventPayload } from '../event-log/payloads.js';
import { isPhase } from '../event-log/schema.js';
import { parseStepName } from '../event-log/step-id.js';
import type { PlanPart } from '../plan/contract.js';
import { countFixLoops } from './fix-loops.js';
import { builtPartsOf, draftPrsOf } from './parts.js';
import { runDuration } from './run-duration.js';

type Row = Record<string, SQLOutputValue>;

export interface PartProgress {
  part: number;
  total: number;
  title: string;
  /** `done` once its review approved it. `stopped` is a run that a cap, a person or a crash ended in this part. */
  state: 'done' | 'running' | 'failed' | 'stopped' | 'pending';
  /** The criteria it delivers. Empty when plan.md cannot be read. */
  criteria: readonly number[];
  fixLoops: number;
  /** Active time. Undefined for a part that did not start. */
  duration: string | undefined;
  pr: EventPayload<'draft_pr'> | undefined;
  /** Its events, without those of a step for the whole ticket, such as `explore-1`. */
  events: Row[];
}

interface PartProgressInput {
  /** Every event of the run in id order: `id`, `type`, `step`, `started_at`, `ended_at` and `payload_json`. */
  events: readonly Row[];
  status: string | null;
  /** When the run ended, or now. */
  endedAt: string | null;
  /** The parts of plan.md, for the ones that did not start. */
  planned: readonly PlanPart[];
}

/** What a part does. The last one also spans the explorer and the pull requests, which are not its work. */
const WORK = ['usage', 'gate', 'verifier', 'review'];

/** Every part of the plan and how far it is. Empty for a plan with one part, and before the build starts. A damaged payload reads as nothing. */
export function partProgress({ events, status, endedAt, planned }: PartProgressInput): PartProgress[] {
  const built = builtPartsOf(events, readTolerantPayload);
  const { drafts } = draftPrsOf(events, readTolerantPayload);
  const total = built.at(-1)?.total ?? 0;
  return Array.from({ length: total }, (_, index): PartProgress => {
    const part = index + 1;
    const plan = planned[index];
    const own = built.find((candidate) => candidate.part === part);
    const base = { part, total, title: own?.title ?? plan?.title.replace(/\s+/g, ' ').trim() ?? '\u2013', criteria: plan?.criteria ?? [] };
    if (own === undefined) return { ...base, state: 'pending', fixLoops: 0, duration: undefined, pr: undefined, events: [] };
    const span = events.filter((event) => Number(event.id) >= own.from && Number(event.id) < own.until);
    const rows = span.filter((event) => event.step === null || parseStepName(String(event.step))?.part !== undefined);
    const last = rows.filter((event) => WORK.includes(String(event.type))).at(-1);
    const done = own.commit !== undefined || (last?.type === 'review' && readTolerantPayload(last, 'review')?.outcome === 'approve');
    const end = done && last !== undefined ? String(last.ended_at ?? last.started_at) : endedAt;
    // A status after its last work, such as `passed`, is not a stop inside the part.
    const statuses = span.filter((event) => event.type === 'run_status' && !(done && last !== undefined && Number(event.id) > Number(last.id)));
    return {
      ...base,
      state: done ? 'done' : isPhase(status) ? 'running' : status === 'needs_human' || status === 'breach' ? 'failed' : 'stopped',
      fixLoops: countFixLoops(rows.filter((event) => event.type === 'loop')),
      duration: runDuration(String(span[0]?.started_at), end, statuses),
      pr: drafts.find((draft) => draft.part === part),
      events: rows,
    };
  });
}
