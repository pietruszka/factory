import type { ReactNode } from 'react';

import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import type { StepFiles } from '../../hooks/use-run-step';
import { decisionCount } from './filter-outputs';
import { why, whyKey } from './step-detail.css';

type Filter = NonNullable<StepFiles['filter_outputs']>;

/** From the counts `filter-1` stored and the pull request it reviewed. */
function filterReason({ gap, findings }: Filter, run: DetailRun): ReactNode {
  if (gap !== null || findings.length === 0) return null;
  const found = findings.length === 1 ? '1 finding' : `${String(findings.length)} findings`;
  const pr = run.review?.pr_number == null ? '' : ` on PR #${String(run.review.pr_number)}`;
  const drafted = run.review?.text == null ? '' : '; the run then drafted review.md';
  return (
    <>
      {`review-1 returned ${found}${pr}, so the filter checked each one against the code.`}
      <br />
      {`It kept ${String(decisionCount(findings, 'keep'))}, marked ${String(decisionCount(findings, 'low_confidence'))} low confidence and dropped ${String(decisionCount(findings, 'drop'))}${drafted}.`}
    </>
  );
}

function grillReason(run: DetailRun, { step }: DetailStep): string {
  const revision = step === 'grill' ? '' : ' after a change request';
  const drawing = step === 'grill' ? 'mockup-v1' : step.replace('grill', 'mockup');
  const drew = run.steps.some((row) => row.step === drawing) ? ' The run then drew the mockup.' : '';
  return `Flow C grilling${revision}. The planner read the ticket and the code, answered what the repo shows, and listed the open questions.${drew}`;
}

/** Why this step ran, for the steps whose stored outputs say it. */
export function WhyItRan({ run, row, files }: { run: DetailRun; row: DetailStep; files: StepFiles }) {
  const reason = files.filter_outputs !== null ? filterReason(files.filter_outputs, run)
    : files.grill_outputs?.gap === null ? grillReason(run, row)
      : null;
  if (reason === null) return null;
  return (
    <div className={why} data-testid="step-detail.why">
      <span className={whyKey}>WHY IT RAN</span>
      <span>{reason}</span>
    </div>
  );
}
