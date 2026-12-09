import { useParams } from 'react-router';

import { useRunDetail, type DetailRun } from '../../hooks/use-run-detail';
import { useRunStep, type StepResponse } from '../../hooks/use-run-step';
import { block, code, label, page } from './step-detail.css';

const TOKENS = [
  ['input', 'input_tokens'],
  ['output', 'output_tokens'],
  ['cache-read', 'cache_read_tokens'],
  ['cache-write', 'cache_write_tokens'],
  ['reasoning', 'reasoning_tokens'],
] as const;

type Usage = DetailRun['steps'][number]['usage'];
type StepFiles = NonNullable<StepResponse['step']>;

function latestAttempt(steps: DetailRun['steps'], step: string): string | null {
  let best: number | null = null;
  for (const row of steps) {
    if (row.step !== step || row.attempt === null) continue;
    if (best === null || row.attempt > best) best = row.attempt;
  }
  return best === null ? null : String(best);
}

function Tokens({ usage }: { usage: Usage }) {
  return (
    <>
      {TOKENS.map(([id, column]) => {
        const value = usage[column];
        return value === null
          ? <p key={column} className={block} data-testid={`step-detail.gap.${column}`}>{`${column} absent`}</p>
          : <p key={column} className={block} data-testid={`step-detail.tokens.${id}`}>{`${value} reported`}</p>;
      })}
      <p className={block} data-testid="step-detail.cost">{usage.cost}</p>
    </>
  );
}

function Files({ files }: { files: StepFiles }) {
  return (
    <>
      {files.prompt === null
        ? <p className={block} data-testid="step-detail.prompt.gap">missing</p>
        : <p className={code} data-testid="step-detail.prompt.body">{files.prompt}</p>}
      {files.diff === null ? null : <p className={code} data-testid="step-detail.diff">{files.diff}</p>}
      {files.review.length === 0
        ? <p className={block} data-testid="step-detail.review.gap">none</p>
        : <p className={code} data-testid="step-detail.review.body">{files.review.join('\n')}</p>}
      {files.plan.map((item) => {
        const prefix = `step-detail.plan.${item.ac}`;
        return (
          <p key={item.ac} className={block}>
            <span data-testid={`${prefix}.ac`}>{`AC-${item.ac}`}</span>
            <span data-testid={`${prefix}.text`}>{item.text}</span>
            <span data-testid={`${prefix}.check`}>{item.check}</span>
          </p>
        );
      })}
      {files.gaps.includes('plan.md') ? <p className={block} data-testid="step-detail.plan.gap">plan.md</p> : null}
    </>
  );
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
  if (runDetail.data === undefined) return <p>Loading</p>;
  if (run == null) return <p data-testid="step-detail.empty">run not found</p>;
  if (resolved === null) return <p data-testid="step-detail.empty">step not found</p>;
  if (stepDetail.data === undefined) return <p>Loading</p>;
  const files = stepDetail.data.step;
  const row = run.steps.find((item) => item.step === named && item.attempt === Number(resolved));
  if (row === undefined || files === null) return <p data-testid="step-detail.empty">step not found</p>;
  return (
    <div className={page}>
      <p className={label}>Request and prompt</p>
      <p className={block} data-testid="step-detail.request.role">{row.role ?? ''}</p>
      <Files files={files} />
      <p className={label}>Tokens</p>
      <Tokens usage={row.usage} />
    </div>
  );
}
