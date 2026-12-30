import type { OutcomeInput } from '../event-log/schema.js';
import { stopRunProcesses, type KillRunOptions, type KillRunResult } from '../kill/kill-run.js';

export interface AbandonRunOptions extends KillRunOptions {
  /** Outcome reason. The command defaults an omitted reason to `superseded` before calling. */
  reason: string;
  /** Outcome note. Omitted from the row when blank. */
  note?: string;
}

/**
 * Moves an open run to `abandoned`, stops its process trees the way `kill` does, writes one `abandoned` event and one
 * outcomes row, and keeps the worktree. The status comes first, so the command that works on the run sees it. Every status `findOpenRun` returns is
 * allowed, including stops that are not a phase.
 */
export async function abandonRun(options: AbandonRunOptions): Promise<KillRunResult> {
  const { run, reason, note, spawner, processTable, graceMs } = options;
  const previousStatus = run.status();
  run.transition('abandoned');
  const { processes, profileLeft } = await stopRunProcesses({
    ...run.context,
    runId: run.runId,
    spawner,
    processTable,
    graceMs,
  });
  run.context.log.appendEvent({ run_id: run.runId, type: 'abandoned', status: 'abandoned', payload: { processes } });
  const outcome: OutcomeInput = { run_id: run.runId, outcome: 'abandoned', reason };
  if (note !== undefined) outcome.note = note;
  run.context.log.appendOutcome(outcome);
  return { runId: run.runId, previousStatus, processes, profileLeft };
}
