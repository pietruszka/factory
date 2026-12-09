import { Link } from 'react-router';

import type { DetailRun } from '../../hooks/use-run-detail';
import { compactTokens } from '../run-list/display';
import { badge, cell, head, heading, stepLink, stepsCard, stepsHead, stepsNote, table, tableWrap, total } from './run-detail.css';

const DASH = '\u2013';

function words(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return hours > 0 ? `${hours}h ${minutes}m ${rest}s` : minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

export function span(startedAt: string | null, endedAt: string | null): string {
  if (startedAt === null || endedAt === null) return DASH;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return DASH;
  return words(ms);
}

function offset(runStart: string | null, stepStart: string | null): string {
  if (runStart === null || stepStart === null) return DASH;
  const ms = Date.parse(stepStart) - Date.parse(runStart);
  if (!Number.isFinite(ms) || ms < 0) return DASH;
  return `+${words(ms)}`;
}

function side(value: number | null): string {
  return value === null ? DASH : compactTokens(String(Math.trunc(value)));
}

function contextCell(used: number | null, window: number | null): string {
  if (window === null || !Number.isInteger(window) || window <= 0) return DASH;
  if (used === null || !Number.isInteger(used) || used < 0) return DASH;
  return `${used} / ${window}`;
}

// shortcut: purpose phrases are fixed in the UI, remove them when a writer stores steps.purpose
export function purposeOf(step: string, stored: string | null): string {
  if (stored !== null) return stored;
  if (step === 'plan') return 'Write the plan';
  if (step === 'write_tests') return 'Write the frozen tests';
  if (step === 'build') return 'Implement the plan';
  if (step.startsWith('review-fix-')) return `Fix review findings ${step.slice('review-fix-'.length)}`;
  if (step.startsWith('verify-fix-')) return `Fix verifier failure ${step.slice('verify-fix-'.length)}`;
  if (step.startsWith('review-')) return 'Review the diff';
  if (step.startsWith('fix-')) return `Fix gate failure ${step.slice('fix-'.length)}`;
  return step;
}

function labelOf(step: string, attempt: number | null): string {
  return attempt !== null && attempt > 1 ? `${step} #${attempt}` : step;
}

function stepTone(status: string | null): 'live' | 'ok' | 'attention' | 'neutral' {
  if (status === 'running') return 'live';
  if (status === 'done') return 'ok';
  if (status === 'failed') return 'attention';
  return 'neutral';
}

export function Steps({ run }: { run: DetailRun }) {
  const count = `${run.steps.length} steps`;
  const latest = run.approvals[run.approvals.length - 1];
  const approval = latest !== undefined && latest.approver !== null && latest.client !== null
    ? `${latest.approver} \u00b7 ${latest.client}`
    : null;
  return (
    <section className={stepsCard}>
      <div className={stepsHead}>
        <h2 className={heading} data-testid="run-detail.steps.heading">Steps</h2>
        <p className={stepsNote}>attempts in order · the Σ row equals the header</p>
      </div>
      <div className={tableWrap}>
        <table className={table}>
          <thead>
            <tr>
              {['Step', 'Role', 'Model', 'Start', 'Duration', 'Cost', 'In / out', 'Context', 'Status', 'Purpose'].map((name) => (
                <th key={name} className={`${cell} ${head}`}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {run.steps.map((step) => {
              const id = step.step ?? 'step';
              const attempt = step.attempt ?? 1;
              const prefix = `run-detail.steps.${id}-${attempt}`;
              const label = labelOf(id, step.attempt);
              const href = run.run_id !== null && step.step !== null && step.attempt !== null
                ? `/runs/${run.run_id}/steps/${step.step}/${step.attempt}`
                : null;
              return (
                <tr key={prefix}>
                  <td className={cell} data-testid={href === null ? `${prefix}.label` : undefined}>
                    {href === null
                      ? label
                      : <Link className={stepLink} to={href} data-testid={`${prefix}.label`}>{label}</Link>}
                  </td>
                  <td className={cell} data-testid={`${prefix}.role`}>{step.role ?? DASH}</td>
                  <td className={cell} data-testid={`${prefix}.model`}>{step.model ?? DASH}</td>
                  <td className={cell} data-testid={`${prefix}.start`}>{offset(run.started_at, step.started_at)}</td>
                  <td className={cell} data-testid={`${prefix}.duration`}>{span(step.started_at, step.ended_at)}</td>
                  <td className={cell} data-testid={`${prefix}.cost`}>{step.usage.cost}</td>
                  <td className={cell} data-testid={`${prefix}.tokens`}>{`${side(step.usage.input_tokens)} / ${side(step.usage.output_tokens)}`}</td>
                  <td className={cell} data-testid={`${prefix}.context`}>{contextCell(step.usage.context_used, step.usage.context_window)}</td>
                  <td className={cell} data-testid={`${prefix}.status`}><span className={badge} data-variant={stepTone(step.status)}>{step.status ?? DASH}</span></td>
                  <td className={cell} data-testid={`${prefix}.purpose`}>{purposeOf(id, step.purpose)}</td>
                </tr>
              );
            })}
            <tr className={total}>
              <td className={cell} data-testid="run-detail.steps.total.label">{count}</td>
              <td className={cell} />
              <td className={cell} />
              <td className={cell} />
              <td className={cell} data-testid="run-detail.steps.total.duration">{run.duration}</td>
              <td className={cell} data-testid="run-detail.steps.total.cost">{run.totals.cost}</td>
              <td className={cell} data-testid="run-detail.steps.total.tokens">{`${side(run.totals.input_tokens)} / ${side(run.totals.output_tokens)}`}</td>
              <td className={cell} />
              <td className={cell} />
              <td className={cell}>{approval === null ? null : <span data-testid="run-detail.steps.total.approval">{approval}</span>}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
