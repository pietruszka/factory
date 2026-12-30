import { formatUsdCents } from '../../../src/cost/format';
import { durationWords } from '../../../src/platform/duration';
import { KpiTile } from '../../components/kpi-tile';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { DASH } from '../../format';
import type { ExplorerBody } from '../../hooks/use-explorer';
import { explorePlain, kpiLimit, note, usageBar, usageGrid, usageHead } from './step-detail.css';

type Check = NonNullable<ExplorerBody['check']>;

const MINUTE_MS = 60_000;

/** `15 rounds · 10m 0s · $1.50`, or a dash when no check saved its limits. */
export function limitsLine(check: Check | null): string {
  return check === null ? DASH : `${check.limits.rounds} rounds \u00b7 ${durationWords(check.limits.minutes * MINUTE_MS)} \u00b7 ${formatUsdCents(check.limits.usd)}`;
}

/** The three limits of a check with what was used of each. Without a check, zero when the explorer never ran. */
export function usageOf({ check, state }: ExplorerBody) {
  const none = (zero: string): string => (state === 'skipped' ? zero : DASH);
  if (check === null) {
    return [
      { id: 'rounds', label: 'Model calls (rounds)', used: none('0'), limit: 'rounds', share: 0 },
      { id: 'minutes', label: 'Time', used: none('0s'), limit: null, share: 0 },
      { id: 'usd', label: 'Cost', used: none('$0.00'), limit: null, share: 0 },
    ];
  }
  const { limits, model_calls, duration_ms, cost_usd } = check;
  return [
    { id: 'rounds', label: 'Model calls (rounds)', used: String(model_calls), limit: `/ ${limits.rounds} rounds`, share: model_calls / limits.rounds },
    { id: 'minutes', label: 'Time', used: durationWords(duration_ms), limit: `/ ${durationWords(limits.minutes * MINUTE_MS)}`, share: duration_ms / (limits.minutes * MINUTE_MS) },
    { id: 'usd', label: 'Cost', used: cost_usd === null ? DASH : formatUsdCents(cost_usd), limit: `/ ${formatUsdCents(limits.usd)}`, share: (cost_usd ?? 0) / limits.usd },
  ];
}

export function ExplorerUsage({ explorer }: { explorer: ExplorerBody }) {
  const { check, state } = explorer;
  return (
    <section className={explorePlain}>
      <SectionHeader title="Explorer usage vs limits" variant="step"><p className={note}>{check === null ? 'no limits saved' : `limits of this check \u00b7 ${limitsLine(check)}`}</p></SectionHeader>
      <div className={usageGrid}>
        {usageOf(explorer).map(({ id, label, used, limit, share }) => {
          const hit = check?.limit_hit === id;
          return (
            <KpiTile
              key={id}
              variant="usage"
              tone={hit ? 'amber' : undefined}
              label={<span className={usageHead}>{label}{hit ? <StatusBadge tone="amber" size="mini" dot={false} testId={`step-detail.explorer.usage.${id}.hit`}>LIMIT HIT</StatusBadge> : null}</span>}
              value={<>{used}{limit === null ? null : <span className={kpiLimit}>{limit}</span>}</>}
              valueTestId={`step-detail.explorer.usage.${id}`}
            >
              <div className={usageBar} data-variant={hit ? 'amber' : state === 'failed' ? 'attention' : undefined}>
                <span style={{ width: `${Math.min(100, Math.round(share * 100))}%` }} />
              </div>
            </KpiTile>
          );
        })}
      </div>
    </section>
  );
}
