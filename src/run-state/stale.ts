import type { ProcessTable } from '../ports/process-table.js';
import type { RunStateContext } from './context.js';
import { ALL_PHASES, transition } from './transition.js';

export interface MarkStaleRunsOptions extends RunStateContext {
  processTable: ProcessTable;
}

interface RecordedProcess {
  id: number;
  runId: string;
  pid: number;
  startTime: string;
}

function openProcesses({ reader }: RunStateContext): RecordedProcess[] {
  const phases = ALL_PHASES.map((phase) => `'${phase}'`).join(', ');
  return reader
    .query(
      `SELECT p.id, p.run_id, p.pid, p.start_time FROM processes p
       JOIN runs r ON r.run_id = p.run_id
       WHERE p.ended_at IS NULL AND r.status IN (${phases})
       ORDER BY p.id`,
    )
    .map((row) => ({ id: Number(row.id), runId: String(row.run_id), pid: Number(row.pid), startTime: String(row.start_time) }));
}

/**
 * Moves every run that sits in a phase to `interrupted` when none of its recorded processes is still
 * the process it was recorded for (pid gone, or recycled by another process). Dead process rows are
 * ended. No pid is signalled. Returns the ids of the runs that were moved.
 */
export async function markStaleRuns(options: MarkStaleRunsOptions): Promise<string[]> {
  const { processTable, ...context } = options;
  const alive = new Map<string, boolean>();
  for (const child of openProcesses(context)) {
    const matches = await processTable.stillMatches(child.pid, child.startTime);
    if (!matches) {
      context.log.endProcess(child.id);
    }
    alive.set(child.runId, (alive.get(child.runId) ?? false) || matches);
  }
  const stale: string[] = [];
  for (const [runId, hasLiveProcess] of alive) {
    if (!hasLiveProcess) stale.push(runId);
  }
  for (const runId of stale) {
    transition(context, runId, 'interrupted');
  }
  return stale;
}
