import { Link, useSearchParams } from 'react-router';

import { StatusBadge } from '../../components/status-badge';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH, purposeOf } from '../../format';
import { crumb, crumbLink, meta, metaItem, metaKey, summary, title, titleRow } from '../run-detail/run-detail.css';
import { attempt, attempts, loopChip, roleChip, stack } from './step-detail.css';

type StepRow = DetailRun['steps'][number];

function stepTone(status: string | null): 'live' | 'ok' | 'attention' | 'neutral' {
  if (status === 'running') return 'live';
  if (status === 'done') return 'ok';
  if (status === 'failed') return 'attention';
  return 'neutral';
}

function fixStep(step: string): boolean {
  return step.startsWith('fix-') || step.startsWith('review-fix-') || step.startsWith('verify-fix-');
}

function attemptLabel(row: StepRow): string {
  const name = `attempt ${row.attempt ?? ''}`;
  return row.status === null ? name : `${name} \u00b7 ${row.status}`;
}

export function StepCrumb({ run, step }: { run: DetailRun; step: string }) {
  const ticket = run.ticket ?? DASH;
  const runHref = run.run_id === null ? null : `/runs/${run.run_id}`;
  return (
    <p className={crumb}>
      <Link className={crumbLink} to="/runs">Runs</Link>
      <span>/</span>
      {runHref === null ? <span>{ticket}</span> : <Link className={crumbLink} to={runHref}>{ticket}</Link>}
      <span>/</span>
      <span>{step}</span>
    </p>
  );
}

function attemptSearch(step: string, params: URLSearchParams): string {
  const tab = params.get('tab');
  const search = new URLSearchParams();
  if (tab === 'conversation' || (tab === 'screenshots' && step === 'build')) search.set('tab', tab);
  const query = search.toString();
  return query === '' ? '' : `?${query}`;
}

export function StepHeader({ run, row, step, attempt: current }: {
  run: DetailRun;
  row: StepRow;
  step: string;
  attempt: string;
}) {
  const [params] = useSearchParams();
  const search = attemptSearch(step, params);
  const ticket = run.ticket ?? DASH;
  const purpose = purposeOf(step, row.purpose);
  const siblings = run.steps
    .filter((item) => item.step === step && item.attempt !== null)
    .slice()
    .sort((left, right) => (left.attempt ?? 0) - (right.attempt ?? 0));
  const cap = run.fix_loops.cap === null ? DASH : String(run.fix_loops.cap);
  return (
    <header className={stack}>
      <div className={titleRow}>
        <h1 className={title}>{ticket}</h1>
        <p className={summary}>{purpose === step ? step : `${step} \u00b7 ${purpose}`}</p>
      </div>
      <div className={meta}>
        <span className={roleChip} data-testid="step-detail.request.role">{row.role ?? ''}</span>
        <StatusBadge tone={stepTone(row.status)} size="detail" border="none" dot>{row.status ?? DASH}</StatusBadge>
        {fixStep(step) && run.fix_loops.count > 0
          ? <span className={loopChip}>{`fix loop ${run.fix_loops.count} / ${cap}`}</span>
          : null}
        {row.model === null ? null : (
          <span className={metaItem}>
            <span className={metaKey}>model</span>
            <span>{row.model}</span>
          </span>
        )}
        {row.exit_reason === null ? null : (
          <span className={metaItem}>
            <span className={metaKey}>exit_reason</span>
            <span>{row.exit_reason}</span>
          </span>
        )}
        <span className={metaItem}>
          <span className={metaKey}>phase</span>
          <span>{run.status ?? DASH}</span>
        </span>
      </div>
      <div className={attempts}>
        {siblings.map((item) => {
          const label = attemptLabel(item);
          const here = String(item.attempt) === current;
          const href = run.run_id === null || item.attempt === null
            ? null
            : `/runs/${run.run_id}/steps/${step}/${item.attempt}${search}`;
          if (href === null || here) {
            return <span key={label} className={attempt} aria-current="page">{label}</span>;
          }
          return <Link key={label} className={attempt} to={href}>{label}</Link>;
        })}
      </div>
    </header>
  );
}
