import { DataTable, head as headVar } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { StepResponse } from '../../hooks/use-run-step';
import { DASH } from '../../format';
import { findingsEnd, findingsWrap, kicker, kickerInline, labelRow, outputsLink, planCell, reviewCount, reviewScope, rowValue, severity } from './step-detail.css';

const head = headVar.run;

type ReviewCard = NonNullable<NonNullable<StepResponse['step']>['review_outputs']>;

function countLine(count: number): string {
  const noun = count === 1 ? '1 finding' : `${String(count)} findings`;
  return `${noun} in this review step \u00b7 no diff`;
}

function placeOf(finding: { file: string | null; line: number | null }): string {
  if (finding.file !== null && finding.line !== null) return `${finding.file}:${String(finding.line)}`;
  return DASH;
}

export function ReviewOutputs(props: { outputs: ReviewCard; runId: string }) {
  const { outputs, runId } = props;
  const findings = outputs.findings;
  const listed = findings !== null && findings.length > 0;
  return (
    <>
      {outputs.outcome === null && !listed ? null : (
        <SectionHeader variant="review">
          {outputs.outcome === null ? null : (
            <StatusBadge
              tone={outputs.outcome === 'approve' ? 'ok' : 'amber'}
              size="step"
              dot
              testId="step-detail.outputs.outcome"
            >
              {outputs.outcome === 'approve' ? 'approved' : 'changes_requested'}
            </StatusBadge>
          )}
          {listed && findings !== null ? (
            <p className={reviewCount} data-testid="step-detail.outputs.count">{countLine(findings.length)}</p>
          ) : null}
        </SectionHeader>
      )}
      {listed && findings !== null ? (
        <>
          <p className={reviewScope} data-testid="step-detail.outputs.scope">
            {'findings of this review step only \u00b7 nothing carried over from other steps'}
          </p>
          <p className={kicker} data-testid="step-detail.outputs.findings-label">{`FINDINGS \u00b7 ${String(findings.length)}`}</p>
          <div className={findingsWrap}>
          <DataTable density="run">
            <thead>
              <tr>
                <th className={`${planCell} ${head}`}>SEVERITY</th>
                <th className={`${planCell} ${head}`}>FINDING</th>
                <th className={`${planCell} ${head} ${findingsEnd}`}>FILE:LINE</th>
              </tr>
            </thead>
            <tbody>
              {findings.map((finding, index) => {
                const id = `step-detail.outputs.finding.${String(index + 1)}`;
                return (
                  <tr key={id}>
                    <td className={planCell}>
                      <span className={severity} data-severity={finding.severity} data-testid={`${id}.severity`}>{finding.severity}</span>
                    </td>
                    <td className={planCell}><span data-testid={`${id}.text`}>{finding.text}</span></td>
                    <td className={`${planCell} ${findingsEnd}`}><span data-testid={`${id}.place`}>{placeOf(finding)}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
          </div>
        </>
      ) : null}
      {findings !== null && findings.length === 0 ? <p className={reviewScope} data-testid="step-detail.outputs.findings-none">findings: none</p> : null}
      {findings === null ? <p className={reviewScope} data-testid="step-detail.outputs.findings-missing">findings not recorded</p> : null}
      {outputs.criteria.map((row) => (
        <div key={row.ac} className={labelRow}>
          <span className={rowValue} data-testid={`step-detail.outputs.criterion.${String(row.ac)}.ac`}>{`AC-${String(row.ac)}`}</span>
          <span className={rowValue} data-testid={`step-detail.outputs.criterion.${String(row.ac)}.status`}>{row.status}</span>
        </div>
      ))}
      <div className={labelRow}>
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
      </div>
      <div className={labelRow}>
        <span className={kickerInline}>DIFF</span>
        <span className={rowValue} data-testid="step-detail.outputs.diff">none for a review step</span>
      </div>
    </>
  );
}
