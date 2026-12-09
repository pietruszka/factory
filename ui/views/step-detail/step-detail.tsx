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
  const runDetail = useRunDetail(id);
  const stepDetail = useRunStep(
    id,
    step === '' ? null : step,
    attempt === '' ? null : attempt,
    runDetail.data?.run?.status ?? null,
  );
  if (runDetail.data === undefined || stepDetail.data === undefined) return <p>Loading</p>;
  const run = runDetail.data.run;
  const files = stepDetail.data.step;
  if (run == null) return <p data-testid="step-detail.empty">run not found</p>;
  const row = run.steps.find((item) => item.step === step && item.attempt === Number(attempt));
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
