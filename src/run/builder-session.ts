import type { EventLogReadOnly } from '../event-log/open.js';

const BUILDER_STEP = /^(build|fix|verify-fix|review-fix)(?:-(\d+))?$/;
const STAGES = ['build', 'fix', 'verify-fix', 'review-fix'];

/** The CLI session of the builder's newest step: the last review fix, then verify fix, then gate fix, then the build. */
export function latestBuilderSession(reader: EventLogReadOnly, runId: string): string | undefined {
  return reader
    .query('SELECT step, attempt, cli_session_id FROM steps WHERE run_id = ? AND cli_session_id IS NOT NULL', runId)
    .flatMap((row) => {
      const match = BUILDER_STEP.exec(String(row.step));
      if (match === null) return [];
      return [{ stage: STAGES.indexOf(String(match[1])), round: Number(match[2] ?? 0), attempt: Number(row.attempt), session: String(row.cli_session_id) }];
    })
    .sort((left, right) => left.stage - right.stage || left.round - right.round || left.attempt - right.attempt)
    .at(-1)?.session;
}
