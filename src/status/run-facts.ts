import type { SQLOutputValue } from 'node:sqlite';

import type { EventLogReadOnly } from '../event-log/open.js';
import type { ProcessTable } from '../ports/process-table.js';

/** Priced and unpriced event counts for one run. `priced === 0` means the run has no dollar figure. */
export interface RunCostTotals {
  usd: number;
  priced: number;
  reported: number;
  unpriced: number;
}

type CostRow = Record<string, SQLOutputValue>;

/**
 * One aggregate for every run that has an event. `usd` and `reported` match the sum `factory status`
 * already shows. `unpriced` is the events that add nothing to that sum.
 */
export function costByRun(reader: EventLogReadOnly): Map<string, RunCostTotals> {
  const rows = reader.query(
    `SELECT run_id,
            SUM(cost_usd) AS usd,
            COUNT(cost_usd) AS n,
            SUM(CASE WHEN cost_usd IS NOT NULL AND usage_source = 'reported' THEN 1 ELSE 0 END) AS reported,
            SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS unpriced
       FROM events
      GROUP BY run_id`,
  );
  const totals = new Map<string, RunCostTotals>();
  for (const row of rows) totals.set(String(row.run_id), totalsOf(row));
  return totals;
}

function totalsOf(row: CostRow): RunCostTotals {
  const priced = Number(row.n);
  return {
    usd: priced === 0 ? 0 : Number(row.usd),
    priced,
    reported: Number(row.reported),
    unpriced: Number(row.unpriced),
  };
}

export interface StatusCost {
  cost_usd?: number;
  cost_source?: 'reported' | 'estimated';
}

/** The status fields for a run's totals. No priced event leaves both fields off, including a stored nothing. */
export function statusCost(totals: RunCostTotals | undefined): StatusCost {
  if (totals === undefined || totals.priced === 0) return {};
  return {
    cost_usd: totals.usd,
    cost_source: totals.reported === totals.priced ? 'reported' : 'estimated',
  };
}

/** True when some un-ended process row of the run still runs the command it was recorded with. */
export async function hasLiveProcess(
  processTable: ProcessTable,
  rows: readonly Record<string, SQLOutputValue>[],
): Promise<boolean> {
  for (const row of rows) {
    if (await processTable.stillMatches(Number(row.pid), String(row.command))) return true;
  }
  return false;
}
