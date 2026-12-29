import { formatUsdCents } from '../cost/format.js';
import type { RunCostTotals } from '../status/run-facts.js';

/** The cost label of one run, or of several added up: `≥` when a price is missing, an en dash when none is known. */
export function costText(totals: Omit<RunCostTotals, 'run_id'> | undefined): string {
  if (totals === undefined || totals.priced === 0) return '\u2013';
  const label = totals.reported === totals.priced ? 'reported' : totals.reported === 0 ? 'est.' : 'reported + est.';
  const figure = `${formatUsdCents(totals.usd)} ${label}`;
  return totals.unpriced > 0 ? `\u2265 ${figure}` : figure;
}
