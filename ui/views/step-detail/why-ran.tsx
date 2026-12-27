import type { DetailRun } from '../../hooks/use-run-detail';
import type { StepResponse } from '../../hooks/use-run-step';
import { decisionCount } from './filter-outputs';
import { why, whyKey } from './step-detail.css';

type Filter = NonNullable<NonNullable<StepResponse['step']>['filter_outputs']>;

/** Why `filter-1` ran, from the counts it stored and the pull request it reviewed. */
export function WhyItRan({ outputs, run }: { outputs: Filter; run: DetailRun }) {
  if (outputs.gap !== null || outputs.findings.length === 0) return null;
  const { findings } = outputs;
  const found = findings.length === 1 ? '1 finding' : `${String(findings.length)} findings`;
  const pr = run.review?.pr_number == null ? '' : ` on PR #${String(run.review.pr_number)}`;
  const drafted = run.review?.text == null ? '' : '; the run then drafted review.md';
  return (
    <div className={why} data-testid="step-detail.why">
      <span className={whyKey}>WHY IT RAN</span>
      <span>
        {`review-1 returned ${found}${pr}, so the filter checked each one against the code.`}
        <br />
        {`It kept ${String(decisionCount(findings, 'keep'))}, marked ${String(decisionCount(findings, 'low_confidence'))} low confidence and dropped ${String(decisionCount(findings, 'drop'))}${drafted}.`}
      </span>
    </div>
  );
}
