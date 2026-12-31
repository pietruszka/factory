import type { EventLogReadOnly } from '../event-log/open.js';
import { parseStepName, type StepKind } from '../event-log/step-id.js';

const STAGES: readonly StepKind[] = ['build', 'fix', 'verify-fix', 'review-fix'];

/** The CLI session of the builder's newest step in the current plan part: the last review fix, then verify fix, then gate fix, then the build. */
export function latestBuilderSession(reader: EventLogReadOnly, runId: string, part?: number): string | undefined {
  return reader
    .query('SELECT step, attempt, cli_session_id FROM steps WHERE run_id = ? AND cli_session_id IS NOT NULL', runId)
    .flatMap((row) => {
      const id = parseStepName(String(row.step));
      if (id === undefined || !STAGES.includes(id.kind) || id.part !== part) return [];
      return [{ stage: STAGES.indexOf(id.kind), round: id.round, attempt: Number(row.attempt), session: String(row.cli_session_id) }];
    })
    .sort((left, right) => left.stage - right.stage || left.round - right.round || left.attempt - right.attempt)
    .at(-1)?.session;
}
