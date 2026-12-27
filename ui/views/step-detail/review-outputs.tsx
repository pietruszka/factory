import { Link } from 'react-router';

import { DataTable, head as headVar } from '../../components/data-table';
import { emptyMark, emptyPanel, emptyTitle, emptyWhy } from '../../components/empty-state.css';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { StepResponse } from '../../hooks/use-run-step';
import { purposeOf } from '../../format';
import {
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
  planRule,
  planStateAside,
  planStateRow,
  planStates,
  reviewApproved,
  reviewCount,
  reviewEmpty,
  reviewGap,
  reviewHead,
  reviewPurpose,
  reviewRow,
  reviewScope,
  reviewVerdict,
  rowValue,
  severity,
} from './step-detail.css';

const head = headVar.run;

type ReviewCard = NonNullable<NonNullable<StepResponse['step']>['review_outputs']>;
type Finding = NonNullable<ReviewCard['findings']>[number];

const GAP = 'not recorded';

function countLine(count: number): string {
  const noun = count === 1 ? '1 finding' : `${String(count)} findings`;
  return `${noun} in this review step \u00b7 no diff`;
}

function placeOf(finding: Finding): string {
  if (finding.file !== null && finding.line !== null) return `${finding.file}:${String(finding.line)}`;
  return GAP;
}

function EmptyReview({ gap }: { gap: 'missing' | 'malformed' }) {
  const title = gap === 'missing' ? 'No review event yet' : 'Review event malformed';
  const why = gap === 'missing'
    ? 'This review step has not written a review event.'
    : 'The stored review payload does not match the review event.';
  return (
    <div className={`${emptyPanel} ${reviewEmpty}`} data-testid="step-detail.outputs.empty">
      <span className={emptyMark} aria-hidden="true">∅</span>
      <p className={emptyTitle} data-testid="step-detail.outputs.empty.title">{title}</p>
      <p className={emptyWhy} data-testid="step-detail.outputs.empty.why">{why}</p>
    </div>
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

export function ReviewOutputs(props: { outputs: ReviewCard; runId: string }) {
  const { outputs, runId } = props;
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
      {listed && findings !== null ? (
        <>
          <p className={reviewScope} data-testid="step-detail.outputs.scope">
            {'findings of this review step only \u00b7 nothing carried over from other steps'}
          </p>
          <div className={findingsHead}>
            <p className={kickerInline} data-testid="step-detail.outputs.findings-label">{`FINDINGS \u00b7 ${String(findings.length)}`}</p>
            <p className={findingsNote}>from this review step only</p>
          </div>
          <div className={findingsWrap}>
            <DataTable density="run" tableClassName={findingsTable}>
              <thead>
                <tr>
                  <th className={`${planCell} ${head} ${findingSeverityCol}`}>SEVERITY</th>
                  <th className={`${planCell} ${head}`}>FINDING</th>
                  <th className={`${planCell} ${head} ${findingFileCol}`}>FILE:LINE</th>
                </tr>
              </thead>
              <tbody>
                {findings.map((finding, index) => {
                  const id = `step-detail.outputs.finding.${String(index + 1)}`;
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
        </>
      ) : null}
      {findings === null ? <p className={reviewScope} data-testid="step-detail.outputs.findings-missing">findings not recorded</p> : null}
      {approved ? null : (
        <div className={reviewRow}>
          <span className={kickerInline}>FIX STEP</span>
          {outputs.fix_step !== null && outputs.fix_attempt !== null ? (
            <a
              className={outputsLink}
              href={`/runs/${runId}/steps/${outputs.fix_step}/${String(outputs.fix_attempt)}`}
              data-testid="step-detail.outputs.fix"
            >
              {`\u2192 ${outputs.fix_step}`}
            </a>
          ) : <span className={rowValue} data-testid="step-detail.outputs.fix">none</span>}
          {outputs.fix_step === null ? null : (
            <span className={`${planStateAside} ${reviewPurpose}`} data-testid="step-detail.outputs.fix.purpose">
              {`${purposeOf(outputs.fix_step, null)} \u00b7 started after this review`}
            </span>
          )}
        </div>
      )}
      {outputs.filter_step === null ? null : (
        <div className={reviewRow}>
          <span className={kickerInline}>FILTER</span>
          <Link className={outputsLink} to={`/runs/${runId}/steps/${outputs.filter_step}`} data-testid="step-detail.outputs.filter">{`\u2192 ${outputs.filter_step}`}</Link>
          <span className={`${planStateAside} ${reviewPurpose}`}>findings above are before filtering</span>
        </div>
      )}
      <div className={reviewRow}>
        <span className={kickerInline}>DIFF</span>
        <span className={rowValue} data-testid="step-detail.outputs.diff">none for a review step</span>
      </div>
      {outputs.outcome === 'changes_requested' ? (
        <>
          <div className={planRule} />
          <div className={planStates}>
            <span className={kickerInline}>OTHER STATE</span>
            <div className={planStateRow}>
              <StatusBadge tone="ok" size="step" dot>approved</StatusBadge>
              <span className={planStateAside} data-testid="step-detail.outputs.other.approved">findings: none · fix step: none</span>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
