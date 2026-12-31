import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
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

/** `part 2 of 3 (Delete a todo)` */
export const partText = ({ part, total, title }: Pick<CurrentPart, 'part' | 'total' | 'title'>): string => `part ${part} of ${total} (${title})`;

/** The plan with only the paths and checks of `part`. The whole plan when there is no part. */
export function planOfPart<P extends Pick<ApprovedPlan, 'allowedPaths' | 'checks' | 'parts'>>(plan: P, part: CurrentPart | undefined): P {
  const own = part === undefined ? undefined : plan.parts[part.part - 1];
  if (own === undefined) return plan;
  return { ...plan, allowedPaths: own.allowed_paths, checks: plan.checks.filter(({ ac }) => own.criteria.includes(ac)) };
}
