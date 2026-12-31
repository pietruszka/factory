import { startsNewRun } from '../event-log/schema.js';
import { pauseNext } from '../run-state/pre-approval-next.js';

/** For a query over `runs r`: 1 when a newer run of the same ticket replaced this one. */
export const REPLACED_SQL = `EXISTS (SELECT 1 FROM runs n WHERE n.repo = r.repo AND n.ticket = r.ticket AND (n.started_at, n.rowid) > (r.started_at, r.rowid))`;

export interface RouteNotes {
  rule?: string;
  /** The route event's `next`, when that event exists. */
  routeNext?: string;
  /** The latest `run_stop` whose status is still the run status. */
  stopNext?: string;
}

/**
 * What a person does next with a run. `passed` has no next step. `refused`, `breach` and `abandoned` start again with
 * `factory run`, unless a newer run replaced them. An `approved` flow C run is planned next. A matching `run_stop` wins.
 * `awaiting_mockup_approval` names approve and change. Only `awaiting_approval` keeps the route next. `planning` waits.
 * `needs_human` with no stored stop names abandon or plan. Every other status has none.
 */
export function nextOf(status: string, ticket: string, notes: RouteNotes, replaced: boolean): string | undefined {
  if (status === 'passed') return undefined;
  if (startsNewRun(status)) return replaced ? undefined : status === 'approved' ? `factory plan ${ticket}` : `factory run ${ticket}`;
  if (notes.stopNext !== undefined) return notes.stopNext;
  if (status === 'awaiting_approval') return notes.routeNext;
  if (status === 'awaiting_mockup_approval') return pauseNext(ticket);
  if (status === 'planning') return 'Wait for the plan step to finish.';
  if (status === 'needs_human') return `Read why the run stopped, then factory abandon ${ticket} or factory plan ${ticket}`;
  return undefined;
}
