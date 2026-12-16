import { useParams } from 'react-router';

import { useRunDetail, type DetailRun } from '../../hooks/use-run-detail';
import { useRunStep } from '../../hooks/use-run-step';
import { layout, main, page } from './step-detail.css';
import { StepCrumb, StepHeader } from './step-header';
import { StepMain } from './step-main';
import { StepRail } from './step-rail';

function latestAttempt(steps: DetailRun['steps'], step: string): string | null {
  let best: number | null = null;
  for (const row of steps) {
    if (row.step !== step || row.attempt === null) continue;
    if (best === null || row.attempt > best) best = row.attempt;
  }
  return best === null ? null : String(best);
}

export function StepDetail() {
  const { runId = '', step = '', attempt = '' } = useParams();
  const id = runId === '' ? null : runId;
  const named = step === '' ? null : step;
  const runDetail = useRunDetail(id);
  const run = runDetail.data?.run ?? null;
  const explicit = attempt === '' ? null : attempt;
  const resolved = explicit ?? (run === null || named === null ? null : latestAttempt(run.steps, named));
  const stepDetail = useRunStep(id, named, resolved, run?.status ?? null);
  if (runDetail.isError && runDetail.data === undefined) return <p data-testid="step-detail.error">could not load run</p>;
  if (runDetail.data === undefined) return <p>Loading</p>;
  if (run == null) return <p data-testid="step-detail.empty">run not found</p>;
  if (resolved === null || named === null) return <p data-testid="step-detail.empty">step not found</p>;
  if (stepDetail.isError && stepDetail.data === undefined) return <p data-testid="step-detail.error">could not load step</p>;
  if (stepDetail.data === undefined) return <p>Loading</p>;
  const files = stepDetail.data.step;
  const row = run.steps.find((item) => item.step === named && item.attempt === Number(resolved));
  if (row === undefined || files === null) return <p data-testid="step-detail.empty">step not found</p>;
  return (
    <div className={page}>
      <StepCrumb run={run} step={named} />
      <div className={layout}>
        <div className={main}>
          <StepHeader run={run} row={row} step={named} attempt={resolved} />
          <StepMain files={files} step={named} attempt={resolved} startedAt={row.started_at} runId={runId} />
        </div>
        <StepRail run={run} row={row} step={named} />
      </div>
    </div>
  );
}
