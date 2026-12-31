import type { EventLogReadOnly } from '../event-log/open.js';
import type { BuiltPart } from './parts.js';

/** One stored check row. `note` is undefined when the row has none. */
export interface StoredCheck {
  gate: string;
  item: string;
  ok: boolean;
  note: string | undefined;
}

/** The event ids of a plan part, or of the whole run. */
export type Span = Pick<BuiltPart, 'from' | 'until'>;
export const WHOLE_RUN: Span = { from: 0, until: Number.MAX_SAFE_INTEGER };

export function storedChecks(reader: EventLogReadOnly, runId: string, { from, until }: Span): StoredCheck[] {
  return reader
    .query(
      'SELECT c.gate, c.item, c.ok, c.note FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? AND e.id > ? AND e.id < ? ORDER BY c.id',
      runId,
      from,
      until,
    )
    .map((row) => ({
      gate: String(row.gate),
      item: String(row.item),
      ok: Number(row.ok) === 1,
      note: row.note === null ? undefined : String(row.note),
    }));
}

/** The latest row's verdict: `missing` with no row, `met` when ok, else its note or `unmet`. */
export function cellOf(row: StoredCheck | undefined): string {
  if (row === undefined) return 'missing';
  return row.ok ? 'met' : (row.note ?? 'unmet');
}
