import type { StepResponse } from '../../hooks/use-run-step';
import { head, heading, table, tableWrap } from '../run-detail/run-detail.css';
import { acCell, card, code, criterion, diffLine, kicker, kickerInline, note, planCell, planTable, prose, reviewRow, sectionHead, stack } from './step-detail.css';

type StepFiles = NonNullable<StepResponse['step']>;

function promptFile(step: string, attempt: string): string {
  return attempt === '1' ? `prompts/${step}.md` : `prompts/${step}-${attempt}.md`;
}

export function StepMain({ files, step, attempt }: { files: StepFiles; step: string; attempt: string }) {
  const promptGap = files.gaps.find((gap) => gap === 'expired' || gap === 'missing');
  return (
    <div className={stack}>
      <section className={stack}>
        <div className={sectionHead}>
          <h2 className={heading}>Request and prompt</h2>
          <p className={note}>{promptFile(step, attempt)}</p>
        </div>
        <div className={card}>
          {promptGap !== undefined
            ? <p className={code} data-testid="step-detail.prompt.gap">{promptGap}</p>
            : <p className={code} data-testid="step-detail.prompt.body">{files.prompt}</p>}
        </div>
      </section>
      <section className={stack}>
        <div className={sectionHead}>
          <h2 className={heading}>Outputs</h2>
          {files.diff === null ? null : <p className={note}>evidence/diff.patch</p>}
        </div>
        <div className={card}>
          {files.diff === null ? null : <p className={diffLine} data-testid="step-detail.diff">{files.diff}</p>}
          {files.review.length === 0
            ? (
              <div className={reviewRow}>
                <span className={kickerInline}>Review findings</span>
                <span data-testid="step-detail.review.gap">none</span>
              </div>
            )
            : (
              <>
                <p className={kicker}>Review findings</p>
                <p className={prose} data-testid="step-detail.review.body">{files.review.join('\n')}</p>
              </>
            )}
        </div>
      </section>
      <section className={stack}>
        <div className={sectionHead}>
          <h2 className={heading}>Plan slice</h2>
          {files.gaps.includes('plan.md')
            ? <p className={note} data-testid="step-detail.plan.gap">plan.md</p>
            : <p className={note}>plan.md · AC-to-check map</p>}
        </div>
        {files.plan.length === 0 ? null : (
          <div className={tableWrap}>
            <table className={`${table} ${planTable}`}>
              <thead>
                <tr>
                  <th className={`${planCell} ${head} ${acCell}`}>AC</th>
                  <th className={`${planCell} ${head}`}>Criterion</th>
                  <th className={`${planCell} ${head}`}>Check</th>
                </tr>
              </thead>
              <tbody>
                {files.plan.map((item) => {
                  const prefix = `step-detail.plan.${item.ac}`;
                  return (
                    <tr key={item.ac}>
                      <td className={`${planCell} ${acCell}`}><span data-testid={`${prefix}.ac`}>{`AC-${item.ac}`}</span></td>
                      <td className={`${planCell} ${criterion}`}><span data-testid={`${prefix}.text`}>{item.text}</span></td>
                      <td className={planCell}><span data-testid={`${prefix}.check`}>{item.check}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
