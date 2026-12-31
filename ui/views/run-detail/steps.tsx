import { Fragment } from 'react';
import { Link } from 'react-router';

import { parseStepName } from '../../../src/event-log/step-id';
import { cell as cellVar, DataTable, TableHead } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import { DASH, exitReasonWords, fixLoopCount, offsetInRun, purposeOf, span, stepLabel, stepTone, tokenCount } from '../../format';
import { PrLink } from './pr-link';
import { draft, partCell, partName, partTitle, stepLink, stepsCard, stepsNote, total } from './run-detail.css';

const cell = cellVar.run;

function contextCell(used: number | null, window: number | null): string {
  if (window === null || !Number.isInteger(window) || window <= 0) return DASH;
  if (used === null || !Number.isInteger(used) || used < 0) return DASH;
  return `${used} / ${window}`;
}

function laterAttempt(steps: DetailRun['steps'], step: string, attempt: number): boolean {
  return steps.some((row) => row.step === step && row.attempt > attempt);
}

function partOf(step: DetailStep): number | undefined {
  return parseStepName(step.step)?.part;
}

function StepRow({ run, step }: { run: DetailRun; step: DetailStep }) {
  const prefix = `run-detail.steps.${step.step}-${step.attempt}`;
  const label = stepLabel(step.step, step.attempt);
  const reason = exitReasonWords(step.exit_reason, laterAttempt(run.steps, step.step, step.attempt));
  return (
    <tr>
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
}

const PART_TONES = { done: 'ok', running: 'live', failed: 'attention', stopped: 'amber', pending: 'neutral' } as const;

/** The row above the steps of a plan part. */
function PartRow({ part }: { part: DetailRun['parts'][number] }) {
  const prefix = `run-detail.steps.part.${part.part}`;
  const own = `${cell} ${partCell}`;
  return (
    <tr>
      <td className={own} colSpan={4} data-testid={`${prefix}.title`}><span className={partName}>{`Part ${part.part} of ${part.total}`}</span><span className={partTitle}>{part.title}</span></td>
      <td className={own} data-testid={`${prefix}.duration`}>{part.duration ?? DASH}</td>
      <td className={own} data-testid={`${prefix}.cost`}>{part.usage.cost}</td>
      <td className={own}>{`${tokenCount(part.usage.input_tokens)} / ${tokenCount(part.usage.output_tokens)}`}</td>
      <td className={own} />
      <td className={own} data-testid={`${prefix}.state`}><StatusBadge tone={PART_TONES[part.state]} size="log" dot>{part.state}</StatusBadge></td>
      <td className={own}>
        {part.pr === null ? null : <><PrLink pr={part.pr} testId={`${prefix}.pr`}>{`PR #${part.pr.number}`}</PrLink>{' '}<span className={draft}>{'draft \u00b7 '}</span></>}
        <span className={draft} data-testid={`${prefix}.fix-loops`}>{part.state === 'pending' ? 'not started' : `fix loops ${fixLoopCount(part.fix_loops)}`}</span>
      </td>
    </tr>
  );
}

export function Steps({ run }: { run: DetailRun }) {
  const count = `${run.steps.length} steps`;
  const latest = run.approvals[run.approvals.length - 1];
  const approval = latest !== undefined && latest.approver !== null && latest.client !== null
    ? `${latest.approver} \u00b7 ${latest.client}`
    : null;
  // Without parts every step is `before`, in the order it ran.
  const firstOfPart = run.parts.length === 0 ? -1 : run.steps.findIndex((step) => partOf(step) !== undefined);
  const before = firstOfPart === -1 ? run.steps : run.steps.slice(0, firstOfPart);
  const after = firstOfPart === -1 ? [] : run.steps.slice(firstOfPart).filter((step) => partOf(step) === undefined);
  const skipped = run.marks.filter((mark) => mark.type === 'explorer');
  return (
    <section className={stepsCard}>
      <SectionHeader title="Steps" titleTestId="run-detail.steps.heading">
        <p className={stepsNote}>attempts in order · the Σ row equals the header</p>
      </SectionHeader>
      <DataTable density="run">
          <TableHead density="run" columns={['Step', 'Role', 'Model', 'Start', 'Duration', 'Cost', 'In / out', 'Context', 'Status', 'Purpose']} />
          <tbody>
            {before.map((step) => <StepRow key={stepLabel(step.step, step.attempt)} run={run} step={step} />)}
            {run.parts.map((part) => (
              <Fragment key={part.part}>
                <PartRow part={part} />
                {run.steps.filter((step) => partOf(step) === part.part).map((step) => <StepRow key={stepLabel(step.step, step.attempt)} run={run} step={step} />)}
              </Fragment>
            ))}
            {after.length === 0 && (run.parts.length === 0 || skipped.length === 0) ? null : (
              <tr>
                <td className={`${cell} ${partCell}`} colSpan={10} data-testid="run-detail.steps.whole-ticket"><span className={partName}>Whole ticket</span><span className={partTitle}>after the last part</span></td>
              </tr>
            )}
            {after.map((step) => <StepRow key={stepLabel(step.step, step.attempt)} run={run} step={step} />)}
            {/* An explorer that never started has an event and no step row. */}
            {skipped.map((mark) => (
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
