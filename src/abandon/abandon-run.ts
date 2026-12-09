import type { ProcessTable } from '../ports/process-table.js';
import type { Spawner } from '../ports/spawner.js';
import { readRun } from '../run-state/context.js';
import { transition } from '../run-state/transition.js';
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
  const { runId, reason, note, spawner, processTable, graceMs, ...context } = options;
  const run = readRun(context, runId);
  const { rows, processes } = await stopRunProcesses({ ...context, runId, spawner, processTable, graceMs });
  transition(context, runId, 'abandoned');
  context.log.appendEvent({ run_id: runId, type: 'abandoned', status: 'abandoned', payload: { processes } });
  for (const row of rows) context.log.endProcess(row.id);
  context.log.appendOutcome({
    run_id: runId,
    outcome: 'abandoned',
    reason,
    ...(note === undefined ? {} : { note }),
  });
  return { runId, previousStatus: run.status, processes };
}
