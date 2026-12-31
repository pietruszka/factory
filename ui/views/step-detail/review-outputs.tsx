import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { DataTable, TableHead } from '../../components/data-table';
import { EditorLink } from '../../components/editor-link';
import { EmptyPanel } from '../../components/empty-state';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { StepFiles, StepResponse } from '../../hooks/use-run-step';
import { DASH, purposeOf } from '../../format';
import { LabelRow } from './label-row';
import {
  acCell,
  criterionVerdictCol,
  findingFileCol,
  findingPlace,
  findingSeverityCol,
  findingText,
  findingsHead,
  findingsNote,
  findingsTable,
  findingsWrap,
  kickerInline,
  outputsLink,
  planCell,
  planStateAside,
  reviewApproved,
  reviewCount,
  reviewEmpty,
  reviewGap,
  reviewHead,
  reviewPurpose,
  reviewScope,
  reviewVerdict,
  rowValue,
  severity,
} from './step-detail.css';

type ReviewCard = NonNullable<NonNullable<StepResponse['step']>['review_outputs']>;
type Finding = NonNullable<ReviewCard['findings']>[number];

const GAP = 'not recorded';

function countLine(count: number): string {
  const noun = count === 1 ? '1 finding' : `${String(count)} findings`;
  return `${noun} in this review step \u00b7 no diff`;
}

function placeOf({ file, line }: Finding): ReactNode {
  if (file === null || line === null) return GAP;
  return <EditorLink root="worktree" path={file} line={line}>{`${file}:${String(line)}`}</EditorLink>;
}

export function FindingsTable({ findings, testId }: { findings: readonly Finding[]; testId: string }) {
  return (
    <div className={findingsWrap}>
      <DataTable density="run" tableClassName={findingsTable}>
        <TableHead density="run" cellClassName={planCell} columns={[{ label: 'SEVERITY', className: findingSeverityCol }, 'FINDING', { label: 'FILE:LINE', className: findingFileCol }]} />
        <tbody>
          {findings.map((finding, index) => {
            const id = `${testId}.finding.${String(index + 1)}`;
            return (
              <tr key={id}>
                <td className={`${planCell} ${findingSeverityCol}`}>
                  {finding.severity === null
                    ? <span className={reviewGap} data-testid={`${id}.severity`}>{GAP}</span>
                    : <span className={severity} data-severity={finding.severity} data-testid={`${id}.severity`}>{finding.severity}</span>}
                </td>
                <td className={planCell}><span className={findingText} data-testid={`${id}.text`}>{finding.text}</span></td>
                <td className={`${planCell} ${findingFileCol}`}>
                  <span className={finding.file !== null && finding.line !== null ? findingPlace : reviewGap} data-testid={`${id}.place`}>{placeOf(finding)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
    </div>
  );
}

const CRITERION_TONE = { unmet: 'attention', missing: 'amber', met: 'ok' } as const;

/** The verdict of the review on each criterion, the ones that are not met first. */
function Criteria({ criteria, plan }: { criteria: ReviewCard['criteria']; plan: StepFiles['plan'] }) {
  if (criteria.length === 0) return null;
  const rows = (['unmet', 'missing', 'met'] as const).flatMap((status) => criteria.filter((item) => item.status === status));
  const met = criteria.filter((item) => item.status === 'met').length;
  return (
    <>
      <div className={findingsHead}><p className={kickerInline} data-testid="step-detail.outputs.criteria">{`CRITERIA \u00b7 ${met} of ${criteria.length} met`}</p></div>
      <div className={findingsWrap}>
        <DataTable density="run" tableClassName={findingsTable}>
          <TableHead density="run" cellClassName={planCell} columns={[{ label: 'AC', className: acCell }, 'CRITERION', { label: 'VERDICT', className: criterionVerdictCol }]} />
          <tbody>
            {rows.map(({ ac, status }) => (
              <tr key={ac}>
                <td className={`${planCell} ${acCell}`}>{`AC-${ac}`}</td>
                <td className={planCell}><span className={findingText} data-testid={`step-detail.outputs.criterion.${ac}.text`}>{plan.find((item) => item.ac === ac)?.text ?? DASH}</span></td>
                <td className={planCell}><StatusBadge tone={CRITERION_TONE[status]} size="log" dot={false} testId={`step-detail.outputs.criterion.${ac}`}>{status}</StatusBadge></td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
    </>
  );
}

function EmptyReview({ gap }: { gap: 'missing' | 'malformed' }) {
  const title = gap === 'missing' ? 'No review event yet' : 'Review event malformed';
  const why = gap === 'missing'
    ? 'This review step has not written a review event.'
    : 'The stored review payload does not match the review event.';
  return (
    <EmptyPanel
      title={title}
      why={why}
      testId="step-detail.outputs.empty"
      titleTestId="step-detail.outputs.empty.title"
      whyTestId="step-detail.outputs.empty.why"
      className={reviewEmpty}
    />
  );
}

function ApprovedLine() {
  return (
    <div className={reviewApproved}>
      <StatusBadge tone="ok" size="step" dot testId="step-detail.outputs.outcome">approved</StatusBadge>
      <span className={planStateAside} data-testid="step-detail.outputs.findings-none">findings: none · fix step: none</span>
    </div>
  );
}

export function ReviewOutputs({ outputs, runId, plan }: { outputs: ReviewCard; runId: string; plan: StepFiles['plan'] }) {
  if (outputs.gap !== null) return <EmptyReview gap={outputs.gap} />;
  const findings = outputs.findings;
  const listed = findings !== null && findings.length > 0;
  const approved = outputs.outcome === 'approve';
  return (
    <>
      {approved ? <ApprovedLine /> : null}
      {outputs.outcome === 'changes_requested' ? (
        <SectionHeader variant="review">
          <div className={reviewHead}>
            <p className={reviewVerdict} data-outcome="changes_requested" data-testid="step-detail.outputs.outcome">changes_requested</p>
            {listed && findings !== null ? (
              <p className={reviewCount} data-testid="step-detail.outputs.count">{countLine(findings.length)}</p>
            ) : null}
          </div>
        </SectionHeader>
      ) : null}
      <Criteria criteria={outputs.criteria} plan={plan} />
      {listed && findings !== null ? (
        <>
          <p className={reviewScope} data-testid="step-detail.outputs.scope">
            {'findings of this review step only \u00b7 nothing carried over from other steps'}
          </p>
          <div className={findingsHead}>
            <p className={kickerInline} data-testid="step-detail.outputs.findings-label">{`FINDINGS \u00b7 ${String(findings.length)}`}</p>
            <p className={findingsNote}>from this review step only</p>
          </div>
          <FindingsTable findings={findings} testId="step-detail.outputs" />
        </>
      ) : null}
      {findings === null ? <p className={reviewScope} data-testid="step-detail.outputs.findings-missing">findings not recorded</p> : null}
      {approved ? null : (
        <LabelRow label="FIX STEP" variant="review">
          {outputs.fix_step !== null && outputs.fix_attempt !== null ? (
            <Link className={outputsLink} to={`/runs/${runId}/steps/${outputs.fix_step}/${String(outputs.fix_attempt)}`} data-testid="step-detail.outputs.fix">{`\u2192 ${outputs.fix_step}`}</Link>
          ) : <span className={rowValue} data-testid="step-detail.outputs.fix">none</span>}
          {outputs.fix_step === null ? null : (
            <span className={`${planStateAside} ${reviewPurpose}`} data-testid="step-detail.outputs.fix.purpose">
              {`${purposeOf(outputs.fix_step, null)} \u00b7 started after this review`}
            </span>
          )}
        </LabelRow>
      )}
      {outputs.filter_step === null ? null : (
        <LabelRow label="FILTER" variant="review">
          <Link className={outputsLink} to={`/runs/${runId}/steps/${outputs.filter_step}`} data-testid="step-detail.outputs.filter">{`\u2192 ${outputs.filter_step}`}</Link>
          <span className={`${planStateAside} ${reviewPurpose}`}>findings above are before filtering</span>
        </LabelRow>
      )}
    </>
  );
}
