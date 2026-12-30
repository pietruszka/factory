import type { OutcomeInput } from '../event-log/schema.js';
import { stopRunProcesses, type KillRunOptions, type KillRunResult } from '../kill/kill-run.js';

export interface AbandonRunOptions extends KillRunOptions {
  /** Outcome reason. The command defaults an omitted reason to `superseded` before calling. */
  reason: string;
  /** Outcome note. Omitted from the row when blank. */
  note?: string;
}

/**
 * Stops the process trees of an open run the way `kill` does, then moves it to `abandoned`, writes one
 * `abandoned` event and one outcomes row, and keeps the worktree. Every status `findOpenRun` returns is
 * allowed, including stops that are not a phase.
 */
export async function abandonRun(options: AbandonRunOptions): Promise<KillRunResult> {
  const { run, reason, note, spawner, processTable, graceMs } = options;
  const previousStatus = run.status();
  const { processes, profileLeft } = await stopRunProcesses({
    ...run.context,
    runId: run.runId,
    spawner,
    processTable,
    graceMs,
  });
  run.transition('abandoned');
  run.context.log.appendEvent({ run_id: run.runId, type: 'abandoned', status: 'abandoned', payload: { processes } });
  const outcome: OutcomeInput = { run_id: run.runId, outcome: 'abandoned', reason };
  if (note !== undefined) outcome.note = note;
  run.context.log.appendOutcome(outcome);
  return { runId: run.runId, previousStatus, processes, profileLeft };
}
