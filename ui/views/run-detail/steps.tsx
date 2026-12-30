import { Link } from 'react-router';

import { cell as cellVar, DataTable, TableHead } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH, exitReasonWords, offsetInRun, purposeOf, span, stepLabel, stepTone, tokenCount } from '../../format';
import { stepLink, stepsCard, stepsNote, total } from './run-detail.css';

const cell = cellVar.run;

function contextCell(used: number | null, window: number | null): string {
  if (window === null || !Number.isInteger(window) || window <= 0) return DASH;
  if (used === null || !Number.isInteger(used) || used < 0) return DASH;
  return `${used} / ${window}`;
}

function laterAttempt(steps: DetailRun['steps'], step: string, attempt: number): boolean {
  return steps.some((row) => row.step === step && row.attempt > attempt);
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
          <TableHead density="run" columns={['Step', 'Role', 'Model', 'Start', 'Duration', 'Cost', 'In / out', 'Context', 'Status', 'Purpose']} />
          <tbody>
            {run.steps.map((step) => {
              const prefix = `run-detail.steps.${step.step}-${step.attempt}`;
              const label = stepLabel(step.step, step.attempt);
              const reason = exitReasonWords(step.exit_reason, laterAttempt(run.steps, step.step, step.attempt));
              return (
                <tr key={prefix}>
                  <td className={cell}>
                    <Link className={stepLink} to={`/runs/${run.run_id}/steps/${step.step}/${step.attempt}`} data-testid={`${prefix}.label`}>{label}</Link>
                  </td>
                  <td className={cell} data-testid={`${prefix}.role`}>{step.role ?? DASH}</td>
                  <td className={cell} data-testid={`${prefix}.model`}>{step.model ?? DASH}</td>
                  <td className={cell} data-testid={`${prefix}.start`}>{offsetInRun(run.started_at, step.started_at)}</td>
                  <td className={cell} data-testid={`${prefix}.duration`}>{span(step.started_at, step.ended_at)}</td>
                  <td className={cell} data-testid={`${prefix}.cost`}>{step.usage.cost}</td>
                  <td className={cell} data-testid={`${prefix}.tokens`}>{`${tokenCount(step.usage.input_tokens)} / ${tokenCount(step.usage.output_tokens)}`}</td>
                  <td className={cell} data-testid={`${prefix}.context`}>{contextCell(step.usage.context_used, step.usage.context_window)}</td>
                  <td className={cell} data-testid={`${prefix}.status`}>
                    <StatusBadge tone={stepTone(step.status)} size="log" dot>{step.status}</StatusBadge>
                    {reason === null ? null : <>{' '}<span data-testid={`${prefix}.exit`}>{reason}</span></>}
                  </td>
                  <td className={cell} data-testid={`${prefix}.purpose`}>{purposeOf(step.step, step.purpose)}</td>
                </tr>
              );
            })}
            {/* An explorer that never started has an event and no step row. */}
            {run.marks.filter((mark) => mark.type === 'explorer').map((mark) => (
              <tr key="explore-1">
                <td className={cell}>
                  <Link className={stepLink} to={`/runs/${run.run_id}/steps/explore-1`} data-testid="run-detail.steps.explore-1-skipped.label">explore-1</Link>
                </td>
                <td className={cell}>explorer</td>
                <td className={cell}>{DASH}</td>
                <td className={cell}>{offsetInRun(run.started_at, mark.started_at)}</td>
                <td className={cell}>{DASH}</td>
                <td className={cell}>{DASH}</td>
                <td className={cell}>{DASH}</td>
                <td className={cell}>{DASH}</td>
                <td className={cell} data-testid="run-detail.steps.explore-1-skipped.status"><StatusBadge tone="neutral" size="log" dot>skipped</StatusBadge></td>
                <td className={cell}>{mark.outcome}</td>
              </tr>
            ))}
            <tr className={total}>
              <td className={cell} data-testid="run-detail.steps.total.label">{count}</td>
              <td className={cell} />
              <td className={cell} />
              <td className={cell} />
              <td className={cell} data-testid="run-detail.steps.total.duration">{run.duration}</td>
              <td className={cell} data-testid="run-detail.steps.total.cost">{run.totals.cost}</td>
              <td className={cell} data-testid="run-detail.steps.total.tokens">{`${tokenCount(run.totals.input_tokens)} / ${tokenCount(run.totals.output_tokens)}`}</td>
              <td className={cell} />
              <td className={cell} />
              <td className={cell}>{approval === null ? null : <span data-testid="run-detail.steps.total.approval">{approval}</span>}</td>
            </tr>
          </tbody>
      </DataTable>
    </section>
  );
}
