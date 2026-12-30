import type { ReactNode } from 'react';

import { parseStepName, stepName } from '../../../src/event-log/step-id';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import type { StepFiles } from '../../hooks/use-run-step';
import { decisionCount } from './filter-outputs';
import { drawingBefore, type Mockup } from './mockup-grid';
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
  const round = parseStepName(step)?.round ?? 1;
  const revision = round === 1 ? '' : ' after a change request';
  const drawing = stepName('mockup', round);
  const drew = run.steps.some((row) => row.step === drawing) ? ' The run then drew the mockup.' : '';
  return `Flow C grilling${revision}. The planner read the ticket and the code, answered what the repo shows, and listed the open questions.${drew}`;
}

function mockupReason({ answering, drawings, version_name }: Mockup, { step }: DetailStep): string | null {
  if (answering === null || version_name === null) return null;
  const { note, comments } = answering;
  const asked = note !== null ? `The owner asked for changes with the note \u201c${note}\u201d. `
    : comments !== 0 ? 'The owner asked for changes in FigCraft comments. ' : '';
  const before = drawingBefore(drawings, step);
  if (before !== undefined) return `${asked}${before.step} drew overlapping layers, so this fix step redrew version ${version_name}.`;
  return asked === '' ? `The grill found UI work, so the planner drew version ${version_name}.` : `${asked}The planner drew version ${version_name} to answer them.`;
}

export function WhyBox({ children }: { children: ReactNode }) {
  return (
    <div className={why} data-testid="step-detail.why">
      <span className={whyKey}>WHY IT RAN</span>
      <span>{children}</span>
    </div>
  );
}

/** Why this step ran, for the steps whose stored outputs say it. */
export function WhyItRan({ run, row, files }: { run: DetailRun; row: DetailStep; files: StepFiles }) {
  const reason = files.filter_outputs !== null ? filterReason(files.filter_outputs, run)
    : files.grill_outputs?.gap === null ? grillReason(run, row)
      : files.mockup_outputs !== null ? mockupReason(files.mockup_outputs, row)
        : null;
  return reason === null ? null : <WhyBox>{reason}</WhyBox>;
}
