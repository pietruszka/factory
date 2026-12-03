import type { EventLogReadOnly } from '../event-log/open.js';

/** The CLI session of the builder's newest step: a review fix, then a verify fix, then a gate fix, then the build. */
export function latestBuilderSession(reader: EventLogReadOnly, runId: string): string | undefined {
  const rows = reader.query(
    "SELECT step, attempt, cli_session_id FROM steps WHERE run_id = ? AND cli_session_id IS NOT NULL AND step IN ('review-fix-2', 'review-fix-1', 'verify-fix-2', 'verify-fix-1', 'fix-2', 'fix-1', 'build')",
    runId,
  );
  for (const step of ['review-fix-2', 'review-fix-1', 'verify-fix-2', 'verify-fix-1', 'fix-2', 'fix-1', 'build']) {
    let best = 0;
    let found: string | undefined;
    for (const row of rows) {
      if (String(row.step) !== step) continue;
      const attempt = Number(row.attempt);
      if (attempt < best) continue;
      best = attempt;
      found = String(row.cli_session_id);
    }
    if (found !== undefined) return found;
  }
  return undefined;
}
