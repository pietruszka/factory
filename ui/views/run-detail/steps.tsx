import { Link } from 'react-router';

import { cell as cellVar, DataTable, head as headVar } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun } from '../../hooks/use-run-detail';
import { compactTokens, DASH, exitReasonWords, purposeOf, span, stepLabel } from '../../format';
import { stepLink, stepsCard, stepsNote, total } from './run-detail.css';

const cell = cellVar.run;
const head = headVar.run;

function words(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return hours > 0 ? `${hours}h ${minutes}m ${rest}s` : minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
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

function laterAttempt(steps: DetailRun['steps'], step: string | null, attempt: number | null): boolean {
  if (step === null || attempt === null) return false;
  return steps.some((row) => row.step === step && row.attempt !== null && row.attempt > attempt);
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
      <SectionHeader title="Steps" titleTestId="run-detail.steps.heading">
        <p className={stepsNote}>attempts in order · the Σ row equals the header</p>
      </SectionHeader>
      <DataTable density="run">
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
              const label = stepLabel(id, step.attempt);
              const reason = exitReasonWords(step.exit_reason, laterAttempt(run.steps, step.step, step.attempt));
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
                  <td className={cell} data-testid={`${prefix}.status`}>
                    <StatusBadge tone={stepTone(step.status)} size="log" dot>{step.status ?? DASH}</StatusBadge>
                    {reason === null ? null : <>{' '}<span data-testid={`${prefix}.exit`}>{reason}</span></>}
                  </td>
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
      </DataTable>
    </section>
  );
}
