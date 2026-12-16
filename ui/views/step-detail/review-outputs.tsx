import type { StepResponse } from '../../hooks/use-run-step';
import { badge, table } from '../run-detail/run-detail.css';
import { kicker, kickerInline, outputsCount, outputsLink, outputsMeta, planCell, reviewRow, severity } from './step-detail.css';

type ReviewCard = NonNullable<NonNullable<StepResponse['step']>['review_outputs']>;

const DASH = '\u2013';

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
      {outputs.outcome === null ? null : (
        <p className={reviewRow}>
          <span
            className={badge}
            data-variant={outputs.outcome === 'approve' ? 'ok' : 'amber'}
            data-testid="step-detail.outputs.outcome"
          >
            {outputs.outcome === 'approve' ? 'approved' : 'changes_requested'}
          </span>
        </p>
      )}
      {listed && findings !== null ? (
        <>
          <p className={outputsCount} data-testid="step-detail.outputs.count">{countLine(findings.length)}</p>
          <p className={outputsMeta} data-testid="step-detail.outputs.scope">
            {'findings of this review step only \u00b7 nothing carried over from other steps'}
          </p>
          <p className={kicker} data-testid="step-detail.outputs.findings-label">{`FINDINGS \u00b7 ${String(findings.length)}`}</p>
          <table className={table}>
            <thead>
              <tr>
                <th className={planCell}>SEVERITY</th>
                <th className={planCell}>FINDING</th>
                <th className={planCell}>FILE:LINE</th>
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
                    <td className={planCell}><span data-testid={`${id}.place`}>{placeOf(finding)}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : null}
      {findings !== null && findings.length === 0 ? <p data-testid="step-detail.outputs.findings-none">findings: none</p> : null}
      {findings === null ? <p data-testid="step-detail.outputs.findings-missing">findings not recorded</p> : null}
      {outputs.criteria.map((row) => (
        <div key={row.ac} className={reviewRow}>
          <span data-testid={`step-detail.outputs.criterion.${String(row.ac)}.ac`}>{`AC-${String(row.ac)}`}</span>
          <span data-testid={`step-detail.outputs.criterion.${String(row.ac)}.status`}>{row.status}</span>
        </div>
      ))}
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
        ) : <span data-testid="step-detail.outputs.fix">none</span>}
      </div>
      <div className={reviewRow}>
        <span className={kickerInline}>DIFF</span>
        <span data-testid="step-detail.outputs.diff">none for a review step</span>
      </div>
    </>
  );
}
