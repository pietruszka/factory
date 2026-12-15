import type { StepResponse } from '../../hooks/use-run-step';
import { head, heading, table, tableWrap } from '../run-detail/run-detail.css';
import { acCell, card, code, criterion, diffLine, kicker, kickerInline, note, outputsBody, outputsCount, outputsLink, outputsMeta, planCell, planTable, prose, reviewRow, sectionHead, stack } from './step-detail.css';

type StepFiles = NonNullable<StepResponse['step']>;
type PlanOutputs = NonNullable<StepFiles['plan_outputs']>;

function promptFile(step: string, attempt: string): string {
  return attempt === '1' ? `prompts/${step}.md` : `prompts/${step}-${attempt}.md`;
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 8)}..`;
}

function clockOf(value: string): string {
  const at = value.indexOf('T');
  const clock = at === -1 ? '' : value.slice(at + 1, at + 9);
  return /^\d{2}:\d{2}:\d{2}$/.test(clock) ? clock : value;
}

function approvalText(outputs: PlanOutputs): string {
  if (outputs.approval === 'approved') return `approved · next: factory run ${outputs.ticket ?? ''}`;
  if (outputs.approval === 'awaiting') return 'awaiting approval';
  return 'plan changed since approval';
}

function approvalMeta(outputs: PlanOutputs): string {
  if (outputs.approval === 'approved') {
    const who = [outputs.approver, outputs.client].filter((part) => part !== null).join(' · ');
    const clock = outputs.approved_at === null ? '' : clockOf(outputs.approved_at);
    return [who, clock].filter((part) => part !== '').join(' · ');
  }
  if (outputs.approval === 'awaiting') {
    return outputs.plan_hash === null
      ? 'no approval yet'
      : `no approval yet · plan_hash sha256 ${shortHash(outputs.plan_hash)}`;
  }
  const approved = outputs.approved_hash === null ? '' : `approved sha256 ${shortHash(outputs.approved_hash)}`;
  const now = outputs.plan_hash === null ? '' : `plan.md now sha256 ${shortHash(outputs.plan_hash)}`;
  return [approved, now].filter((part) => part !== '').join(' · ');
}

function PlanCard({ outputs }: { outputs: PlanOutputs }) {
  return (
    <>
      {outputs.gap ? <p className={code} data-testid="step-detail.outputs.gap">plan.md</p> : (
        <div className={outputsBody}>
          <p className={outputsCount} data-testid="step-detail.outputs.count">{`${outputs.ac_count} ACs`}</p>
          <p className={outputsMeta} data-testid="step-detail.outputs.split">{`${outputs.test_count} tests · ${outputs.manual_count} manual checks`}</p>
          <p className={outputsMeta} data-testid="step-detail.outputs.hint">each AC maps to one check · the map is in the Plan slice below</p>
          <p className={outputsMeta} data-testid="step-detail.outputs.per-test">
            {outputs.per_test === 'on' ? 'per-test verification: on' : 'per-test verification: off (no test report configured)'}
          </p>
          <a className={outputsLink} href="#plan-slice" data-testid="step-detail.outputs.link">Plan slice ↓</a>
        </div>
      )}
      {outputs.gap || outputs.plan_hash === null ? null : (
        <div className={reviewRow}>
          <span className={kickerInline}>Plan hash</span>
          <span data-testid="step-detail.outputs.hash">{`sha256 ${shortHash(outputs.plan_hash)}`}</span>
        </div>
      )}
      <div className={reviewRow}>
        <span className={kickerInline}>Approval</span>
        <span data-testid="step-detail.outputs.approval">{approvalText(outputs)}</span>
      </div>
      <p className={outputsMeta} data-testid="step-detail.outputs.approval.meta">{approvalMeta(outputs)}</p>
      <div className={reviewRow}>
        <span className={kickerInline}>Diff · findings</span>
        <span data-testid="step-detail.outputs.none">none for a plan step</span>
      </div>
    </>
  );
}

function BuildOutputs({ files }: { files: StepFiles }) {
  return (
    <>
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
    </>
  );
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
          {files.plan_outputs !== null && step === 'plan'
            ? <p className={note} data-testid="step-detail.outputs.note">plan.md · approvals</p>
            : files.diff === null ? null : <p className={note}>evidence/diff.patch</p>}
        </div>
        <div className={card}>
          {files.plan_outputs !== null && step === 'plan'
            ? <PlanCard outputs={files.plan_outputs} />
            : <BuildOutputs files={files} />}
        </div>
      </section>
      <section className={stack} id="plan-slice">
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
