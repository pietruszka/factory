import type { RunStatus } from '../../../src/event-log/schema';
import { RUN_STATUSES } from '../../../src/event-log/schema';
import type { StepResponse } from '../../hooks/use-run-step';
import { variant } from '../run-list/display';
import { badge, head, heading, table, tableWrap } from '../run-detail/run-detail.css';
import { localClock, viewerZone } from './clock';
import { outputLayout } from './output-layout';
import { ReviewOutputs } from './review-outputs';
import { acCell, card, code, criterion, diffLine, kicker, kickerInline, liveDot, note, outputsBody, outputsCount, outputsFile, outputsLink, outputsMeta, pendingBar, planCell, planTable, prose, reviewRow, sectionHead, stack, stoppedCard } from './step-detail.css';

type StepFiles = NonNullable<StepResponse['step']>;
type PlanOutputs = NonNullable<StepFiles['plan_outputs']>;
type Outputs = StepFiles['outputs'];

const DASH = '\u2013';
const PENDING_ID: Record<string, string> = {
  DIFF: 'diff',
  SUMMARY: 'summary',
  ACs: 'acs',
  'Plan hash': 'plan-hash',
  Approval: 'approval',
  Verdict: 'verdict',
  Findings: 'findings',
  Tests: 'tests',
  Output: 'output',
};

function pendingId(label: string): string {
  return PENDING_ID[label] ?? 'output';
}

function chipKind(status: string | null) {
  if (status !== null && (RUN_STATUSES as readonly string[]).includes(status)) return variant(status as RunStatus);
  return 'neutral' as const;
}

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

function RunningOutputs({ startedAt, pending }: { startedAt: string | null; pending: readonly string[] }) {
  return (
    <>
      <p className={kicker} data-testid="step-detail.outputs.pending"><span className={liveDot} />outputs pending</p>
      <p className={note} data-testid="step-detail.outputs.since">{`running since ${localClock(startedAt, viewerZone())}`}</p>
      {pending.map((label) => (
        <div key={label}>
          <div className={reviewRow}>
            <span className={kickerInline}>{label}</span>
            <span data-testid={`step-detail.outputs.pending.${pendingId(label)}`}>pending</span>
          </div>
          <div className={pendingBar} />
        </div>
      ))}
    </>
  );
}

function StoppedOutputs({ outputs }: { outputs: Outputs }) {
  return (
    <>
      <p className={kicker} data-testid="step-detail.outputs.stopped">{'STOPPED \u00b7 NO OUTPUTS'}</p>
      <p className={reviewRow}>
        <span className={badge} data-variant={chipKind(outputs.run_status)} data-testid="step-detail.outputs.run-status">{outputs.run_status ?? DASH}</span>
      </p>
      <p className={note} data-testid="step-detail.outputs.exit-reason">{outputs.exit_reason ?? DASH}</p>
      <p className={note} data-testid="step-detail.outputs.next">{DASH}</p>
      <p className={note} data-testid="step-detail.outputs.next-command">{outputs.next_command ?? DASH}</p>
    </>
  );
}

function NoChanges() {
  return (
    <>
      <p className={kicker} data-testid="step-detail.outputs.delta">{'+0\u22120'}</p>
      <p className={prose} data-testid="step-detail.outputs.no-changes">no changes in this step</p>
    </>
  );
}

function renderOutputs(files: StepFiles, step: string, startedAt: string | null, runId: string) {
  const state = files.outputs.state;
  if (state === 'running') return <RunningOutputs startedAt={startedAt} pending={files.outputs.pending} />;
  if (state === 'stopped') return <StoppedOutputs outputs={files.outputs} />;
  if (state === 'no_changes') return <NoChanges />;
  const layout = outputLayout(step);
  if (layout === 'plan' && files.plan_outputs !== null) return <PlanCard outputs={files.plan_outputs} />;
  if (layout === 'review' && files.review_outputs !== null) return <ReviewOutputs outputs={files.review_outputs} runId={runId} />;
  if (layout === 'tests' && files.test_outputs !== null) return <TestsCard files={files} />;
  if (layout === 'build' && files.builder_outputs !== null) return <BuilderOutputs files={files} />;
  return <BuildOutputs files={files} />;
}

function headerNote(step: string, files: StepFiles): { text: string; marked: boolean } | null {
  const state = files.outputs.state;
  if (state === 'stopped') return { text: 'no outputs', marked: true };
  if (state === 'running' || state === 'no_changes') return { text: 'evidence/diff.patch', marked: true };
  const layout = outputLayout(step);
  if (layout === 'plan' && files.plan_outputs !== null) return { text: 'plan.md \u00b7 approvals', marked: true };
  if (layout === 'review' && files.review_outputs !== null) return { text: 'review event \u00b7 review.md', marked: true };
  if (layout === 'tests' && files.test_outputs !== null) return { text: 'frozen-tests.json', marked: true };
  if (layout === 'build' && files.builder_outputs !== null) return { text: 'evidence/diff.patch', marked: true };
  if (files.diff !== null) return { text: 'evidence/diff.patch', marked: false };
  return null;
}

function runTotalText(total: { files: number; added: number; removed: number } | null): string {
  if (total === null) return 'run total \u2013';
  const files = total.files === 1 ? '1 file' : `${total.files} files`;
  return `run total +${total.added} \u2212${total.removed} in ${files}`;
}

function ReviewFindings({ review }: { review: readonly string[] }) {
  if (review.length === 0) {
    return (
      <div className={reviewRow}>
        <span className={kickerInline}>Review findings</span>
        <span data-testid="step-detail.review.gap">none</span>
      </div>
    );
  }
  return (
    <>
      <p className={kicker}>Review findings</p>
      <p className={prose} data-testid="step-detail.review.body">{review.join('\n')}</p>
    </>
  );
}

function TestsCard({ files }: { files: StepFiles }) {
  const tests = files.test_outputs;
  if (tests === null) return null;
  return (
    <>
      <p className={kicker} data-testid="step-detail.outputs.frozen.label">current frozen list</p>
      {tests.frozen === null
        ? <p data-testid="step-detail.outputs.frozen.missing">frozen list is missing</p>
        : tests.frozen.map((file) => (
          <div key={file.path} className={reviewRow}>
            <span data-testid={`step-detail.outputs.frozen.${file.path}`}>{file.path}</span>
            <span data-testid={`step-detail.outputs.frozen.${file.path}.sha`}>{`sha256 ${shortHash(file.sha256)}`}</span>
          </div>
        ))}
      {tests.files === null ? null : (
        <>
          <p className={kicker} data-testid="step-detail.outputs.changed">this attempt</p>
          {tests.files.map((file) => (
            <div key={file.path} className={reviewRow}>
              <span data-testid={`step-detail.outputs.file.${file.path}`}>{file.path}</span>
              <span data-testid={`step-detail.outputs.file.${file.path}.kind`}>{file.kind}</span>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function BuildOutputs({ files }: { files: StepFiles }) {
  return (
    <>
      {files.diff === null ? null : <p className={diffLine} data-testid="step-detail.diff">{files.diff}</p>}
      <ReviewFindings review={files.review} />
    </>
  );
}

function BuilderOutputs({ files }: { files: StepFiles }) {
  const built = files.builder_outputs;
  if (built === null) return <BuildOutputs files={files} />;
  return (
    <>
      <p className={outputsMeta} data-testid="step-detail.outputs.run-total">{runTotalText(built.run_total)}</p>
      {built.changes.map((change) => (
        <div className={reviewRow} key={change.path}>
          <span className={outputsFile} data-testid={`step-detail.outputs.file.${change.path}`}>{change.path}</span>
          <span data-testid={`step-detail.outputs.kind.${change.path}`}>{change.kind}</span>
        </div>
      ))}
      <ReviewFindings review={files.review} />
    </>
  );
}

export function StepMain({ files, step, attempt, startedAt, runId }: { files: StepFiles; step: string; attempt: string; startedAt: string | null; runId: string }) {
  const promptGap = files.gaps.find((gap) => gap === 'expired' || gap === 'missing');
  const noteLine = headerNote(step, files);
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
          {noteLine === null ? null : (
            <p className={note} {...(noteLine.marked ? { 'data-testid': 'step-detail.outputs.note' } : {})}>{noteLine.text}</p>
          )}
        </div>
        <div className={files.outputs.state === 'stopped' ? stoppedCard : card}>
          {renderOutputs(files, step, startedAt, runId)}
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
