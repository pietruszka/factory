import type { ReactNode } from 'react';

import type { ScreenshotsBody } from '../../hooks/use-screenshots';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import type { StepFiles } from '../../hooks/use-run-step';
import { DataTable, TableHead } from '../../components/data-table';
import { EditorLink } from '../../components/editor-link';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { DASH, hashPrefix, localClock, runStatusOf, variant, viewerZone } from '../../format';
import { FileRow } from './file-row';
import { LabelRow } from './label-row';
import { ScreenshotStrip } from './screenshot-strip';
import { outputLayout } from './output-layout';
import { PlanViewer } from './plan-viewer';
import { FilterOutputs } from './filter-outputs';
import { GrillOutputs } from './grill-outputs';
import { MockupOutputs } from './mockup-outputs';
import { FindingsTable, ReviewOutputs } from './review-outputs';
import { acCell, accentValue, code, countLine, countPair, criterion, deltaFigure, deltaRow, diffLine, kicker, kickerInline, liveDot, minus, minusInline, note, outputsBody, outputsCount, outputsLink, outputsMeta, outputsPad, pendingRow, pendingTitle, pendingWord, planCell, planRule, planStateAside, planStateRow, planStates, planTable, plus, plusInline, reviewScope, rowAside, rowValue, sinceLine, skeleton, stack, stoppedTitle } from './step-detail.css';

type PlanOutputs = NonNullable<StepFiles['plan_outputs']>;
type Outputs = StepFiles['outputs'];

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

const DIFF_PATCH = <EditorLink root="run" path="evidence/diff.patch">evidence/diff.patch</EditorLink>;
const PLAN_MD = <EditorLink root="run" path="plan.md">plan.md</EditorLink>;

function promptFile(runId: string, step: string, attempt: string): string {
  return attempt === '1' ? `runs/${runId}/prompts/${step}.md` : `runs/${runId}/prompts/${step}-${attempt}.md`;
}

function clockOf(value: string): string {
  const at = value.indexOf('T');
  const clock = at === -1 ? '' : value.slice(at + 1, at + 9);
  return /^\d{2}:\d{2}:\d{2}$/.test(clock) ? clock : value;
}

function approvalNode(outputs: PlanOutputs, status: DetailRun['status']) {
  if (outputs.approval === 'approved') {
    return (
      <>
        <StatusBadge tone="ok" size="step" dot>approved</StatusBadge>{status === 'awaiting_approval' ? ` · next: factory run ${outputs.ticket ?? ''}` : null}
      </>
    );
  }
  const word = outputs.approval === 'awaiting' ? 'awaiting approval' : 'plan changed since approval';
  return <StatusBadge tone="amber" size="step" dot>{word}</StatusBadge>;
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
      : `no approval yet · plan_hash sha256 ${hashPrefix(outputs.plan_hash)}`;
  }
  const approved = outputs.approved_hash === null ? '' : `approved sha256 ${hashPrefix(outputs.approved_hash)}`;
  const now = outputs.plan_hash === null ? '' : `plan.md now sha256 ${hashPrefix(outputs.plan_hash)}`;
  return [approved, now].filter((part) => part !== '').join(' · ');
}

function PlanCard({ outputs, status }: { outputs: PlanOutputs; status: DetailRun['status'] }) {
  return (
    <>
      {outputs.gap ? <p className={code} data-testid="step-detail.outputs.gap">plan.md</p> : (
        <div className={outputsBody}>
          <div className={countLine}>
            <div className={countPair}>
              <p className={outputsCount} data-testid="step-detail.outputs.count">{`${outputs.ac_count} ACs`}</p>
              <p className={outputsMeta} data-testid="step-detail.outputs.split">{`${outputs.test_count} tests · ${outputs.manual_count} manual checks`}</p>
            </div>
            <a className={outputsLink} href="#plan-slice" data-testid="step-detail.outputs.link">Plan slice ↓</a>
          </div>
          <p className={outputsMeta} data-testid="step-detail.outputs.hint">each AC maps to one check · the map is in the Plan slice below</p>
          <p className={outputsMeta} data-testid="step-detail.outputs.per-test">
            {outputs.per_test === 'on' ? 'per-test verification: on' : 'per-test verification: off (no test report configured)'}
          </p>
        </div>
      )}
      {outputs.gap || outputs.plan_hash === null ? null : (
        <LabelRow label="Plan hash">
          <span className={rowValue} data-testid="step-detail.outputs.hash">{`sha256 ${hashPrefix(outputs.plan_hash)}`}</span>
        </LabelRow>
      )}
      <LabelRow label="Approval">
        <span className={rowValue} data-testid="step-detail.outputs.approval">{approvalNode(outputs, status)}</span>
        <span className={rowAside} data-testid="step-detail.outputs.approval.meta">{approvalMeta(outputs)}</span>
      </LabelRow>
      <div className={planRule} />
      {outputs.approval === 'approved' ? (
        <>
          <div className={planStates}>
            <span className={kickerInline}>Other states</span>
            <div className={planStateRow}>
              <StatusBadge tone="human" size="step" dot>awaiting approval</StatusBadge>
              <span className={planStateAside} data-testid="step-detail.outputs.other.awaiting">{approvalMeta({ ...outputs, approval: 'awaiting' })}</span>
            </div>
            <div className={planStateRow}>
              <StatusBadge tone="amber" size="step" dot>plan changed since approval</StatusBadge>
              <span className={planStateAside} data-testid="step-detail.outputs.other.changed">{approvalMeta({ ...outputs, approval: 'changed' })}</span>
            </div>
          </div>
          <div className={planRule} />
        </>
      ) : null}
      <LabelRow label="Diff · findings">
        <span className={rowValue} data-testid="step-detail.outputs.none">none for a plan step</span>
      </LabelRow>
      <div className={planRule} />
    </>
  );
}

function RunningOutputs({ startedAt, pending }: { startedAt: string | null; pending: readonly string[] }) {
  return (
    <>
      <SectionHeader variant="pending">
        <p className={pendingTitle} data-testid="step-detail.outputs.pending"><span className={liveDot} />outputs pending</p>
        <p className={sinceLine}>
          <span data-testid="step-detail.outputs.since">{`running since ${localClock(startedAt, viewerZone())}`}</span>
          <span> · written when the step ends</span>
        </p>
      </SectionHeader>
      {pending.map((label, index) => (
        <div className={pendingRow} key={label}>
          <span className={kickerInline}>{label}</span>
          <span className={pendingWord} data-testid={`step-detail.outputs.pending.${pendingId(label)}`}>pending</span>
          <span className={skeleton} data-span={index === 0 ? 'long' : 'short'} />
        </div>
      ))}
    </>
  );
}

function StoppedOutputs({ outputs }: { outputs: Outputs }) {
  return (
    <>
      <p className={stoppedTitle} data-testid="step-detail.outputs.stopped">{'STOPPED \u00b7 NO OUTPUTS'}</p>
      <LabelRow label="Stop reason">
        <StatusBadge tone={variant(runStatusOf(outputs.run_status))} size="step" dot testId="step-detail.outputs.run-status">{outputs.run_status ?? DASH}</StatusBadge>
        <span className={rowValue} data-testid="step-detail.outputs.exit-reason">{outputs.exit_reason ?? DASH}</span>
      </LabelRow>
      <LabelRow label="Next">
        <span className={rowValue} data-testid="step-detail.outputs.next">{DASH}</span>
      </LabelRow>
      <LabelRow label="Next command">
        <span className={outputs.next_command === null ? rowValue : accentValue} data-testid="step-detail.outputs.next-command">{outputs.next_command ?? DASH}</span>
      </LabelRow>
    </>
  );
}

function NoChanges() {
  return (
    <div className={deltaRow}>
      <p className={deltaFigure} data-testid="step-detail.outputs.delta"><span className={plus}>+0</span><span className={minus}>{'\u22120'}</span></p>
      <p className={outputsMeta} data-testid="step-detail.outputs.no-changes">no changes in this step</p>
    </div>
  );
}

function RunTotal({ total }: { total: { files: number; added: number; removed: number } | null }) {
  if (total === null) return <>{`run total ${DASH}`}</>;
  const files = total.files === 1 ? '1 file' : `${String(total.files)} files`;
  return (
    <>
      {'run total '}
      <span className={plusInline}>{`+${String(total.added)}`}</span>
      {' '}
      <span className={minusInline}>{`\u2212${String(total.removed)}`}</span>
      {` in ${files}`}
    </>
  );
}

function changedLine(count: number): string {
  const noun = count === 1 ? '1 file' : `${String(count)} files`;
  return `${noun} changed in this step ·`;
}

function ReviewFindings({ review }: Pick<StepFiles, 'review'>) {
  if (review === null || review.length === 0) {
    return (
      <LabelRow label="Review findings">
        <span className={rowValue} data-testid="step-detail.review.gap">{review === null ? 'not recorded' : 'none'}</span>
      </LabelRow>
    );
  }
  return (
    <>
      <p className={kicker}>Review findings</p>
      <FindingsTable findings={review} testId="step-detail.review" />
    </>
  );
}

function TestsCard({ tests }: { tests: NonNullable<StepFiles['test_outputs']> }) {
  return (
    <>
      <p className={kicker} data-testid="step-detail.outputs.frozen.label">current frozen list</p>
      {tests.frozen === null
        ? <p className={reviewScope} data-testid="step-detail.outputs.frozen.missing">frozen list is missing</p>
        : tests.frozen.map((file) => (
          <FileRow key={file.path} path={file.path} detail={`sha256 ${hashPrefix(file.sha256)}`} testId={`step-detail.outputs.frozen.${file.path}`} detailTestId={`step-detail.outputs.frozen.${file.path}.sha`} />
        ))}
      {tests.files === null ? null : (
        <>
          <p className={kicker} data-testid="step-detail.outputs.changed">this attempt</p>
          {tests.files.map((file) => (
            <FileRow key={file.path} path={file.path} detail={file.kind} testId={`step-detail.outputs.file.${file.path}`} detailTestId={`step-detail.outputs.file.${file.path}.kind`} />
          ))}
        </>
      )}
    </>
  );
}

function BuildOutputs({ diff, review }: Pick<StepFiles, 'diff' | 'review'>) {
  return (
    <>
      {diff === null ? null : <p className={diffLine} data-testid="step-detail.diff">{diff}</p>}
      <ReviewFindings review={review} />
    </>
  );
}

function BuilderOutputs({ built, review }: { built: NonNullable<StepFiles['builder_outputs']>; review: StepFiles['review'] }) {
  return (
    <>
      <div className={deltaRow}>
        <p className={outputsMeta}>{changedLine(built.changes.length)}</p>
        <p className={outputsMeta} data-testid="step-detail.outputs.run-total"><RunTotal total={built.run_total} /></p>
      </div>
      {built.changes.map((change) => (
        <FileRow key={change.path} path={change.path} detail={change.kind} testId={`step-detail.outputs.file.${change.path}`} detailTestId={`step-detail.outputs.kind.${change.path}`} />
      ))}
      <ReviewFindings review={review} />
    </>
  );
}

interface StepMainProps {
  run: DetailRun;
  row: DetailStep;
  files: StepFiles;
  strip: ScreenshotsBody | null;
  onViewShots: () => void;
  onOpenShot: (file: string) => void;
}

interface OutputsCard {
  body: ReactNode;
  /** The line in the section header. `marked` gives it the note test id. */
  note: { text: ReactNode; marked: boolean } | null;
}

function outputsCard({ run, row, files, onViewShots, onOpenShot }: StepMainProps): OutputsCard {
  const { step } = row;
  const runId = run.run_id;
  const marked = (text: ReactNode, body: ReactNode): OutputsCard => ({ body, note: { text, marked: true } });
  const { outputs, plan_outputs, review_outputs, filter_outputs, grill_outputs, mockup_outputs, test_outputs, builder_outputs } = files;
  if (outputs.state === 'running') return marked(DIFF_PATCH, <RunningOutputs startedAt={row.started_at} pending={outputs.pending} />);
  if (outputs.state === 'stopped') return marked('no outputs', <StoppedOutputs outputs={outputs} />);
  if (outputs.state === 'no_changes') return marked(DIFF_PATCH, <NoChanges />);
  const layout = outputLayout(step);
  if (layout === 'plan' && plan_outputs !== null) return marked(<>{PLAN_MD}{' \u00b7 approvals'}</>, <PlanCard outputs={plan_outputs} status={run.status} />);
  if (layout === 'review' && review_outputs !== null) return marked('review event \u00b7 review.md', <ReviewOutputs outputs={review_outputs} runId={runId} />);
  if (layout === 'filter' && filter_outputs !== null) return marked('review_filter event', <FilterOutputs outputs={filter_outputs} runId={runId} />);
  if (layout === 'grill' && grill_outputs !== null) return marked('grill.json', <GrillOutputs outputs={grill_outputs} runId={runId} />);
  if (layout === 'mockup' && mockup_outputs !== null) {
    return marked('mockup_exported event', <MockupOutputs outputs={mockup_outputs} run={run} step={step} onViewAll={onViewShots} onOpen={onOpenShot} />);
  }
  if (layout === 'tests' && test_outputs !== null) return marked(<EditorLink root="run" path="frozen-tests.json">frozen-tests.json</EditorLink>, <TestsCard tests={test_outputs} />);
  if (layout === 'build' && builder_outputs !== null) return marked(DIFF_PATCH, <BuilderOutputs built={builder_outputs} review={files.review} />);
  return {
    body: <BuildOutputs diff={files.diff} review={files.review} />,
    note: files.diff === null ? null : { text: DIFF_PATCH, marked: false },
  };
}

export function StepMain(props: StepMainProps) {
  const { run, row, files, strip, onViewShots, onOpenShot } = props;
  const { step } = row;
  const attempt = String(row.attempt);
  const prompt = promptFile(run.run_id, step, attempt);
  const promptGap = files.gaps.find((gap) => gap === 'missing');
  const card = outputsCard(props);
  return (
    <div className={stack}>
      <section className={stack} id="request">
        <SectionHeader title="Request and prompt" variant="step">
          <p className={note} data-testid="step-detail.prompt.path"><EditorLink root="run" path={prompt}>{prompt}</EditorLink></p>
        </SectionHeader>
        <Panel>
          {promptGap !== undefined
            ? <p className={code} data-testid="step-detail.prompt.gap">{promptGap}</p>
            : <p className={code} data-testid="step-detail.prompt.body">{files.prompt}</p>}
        </Panel>
      </section>
      <section className={stack}>
        <SectionHeader title="Outputs" variant="step">
          {card.note === null ? null : (
            <p className={note} {...(card.note.marked ? { 'data-testid': 'step-detail.outputs.note' } : {})}>{card.note.text}</p>
          )}
        </SectionHeader>
        {files.outputs.state === 'stopped'
          ? (
            <Panel pad="stopped" tone="error">
              {card.body}
              {step === 'plan' ? (
                <PlanViewer plan={files.plan_md} outputs={files.plan_outputs} promptPath={prompt} />
              ) : null}
            </Panel>
          )
          : (
            <Panel className={outputsPad}>
              {card.body}
              {step === 'plan' ? (
                <PlanViewer plan={files.plan_md} outputs={files.plan_outputs} promptPath={prompt} />
              ) : null}
            </Panel>
          )}
      </section>
      {strip === null ? null : (
        <ScreenshotStrip
          dir={strip.dir}
          attempt={attempt}
          shots={strip.shots}
          onViewAll={onViewShots}
          onOpen={onOpenShot}
        />
      )}
      {/* Flow F writes no plan.md, and a flow C grill or drawing runs before there is one. */}
      {run.flow !== 'F' && files.grill_outputs === null && files.mockup_outputs === null ? (
        <section className={stack} id="plan-slice">
          <SectionHeader title="Plan slice" variant="step">
            {files.gaps.includes('plan.md')
              ? <p className={note} data-testid="step-detail.plan.gap">plan.md</p>
              : <p className={note} data-testid="step-detail.plan.note">{PLAN_MD} · AC-to-check map</p>}
          </SectionHeader>
          {files.plan.length === 0 ? null : (
            <DataTable density="run" tableClassName={planTable}>
                <TableHead density="run" cellClassName={planCell} columns={[{ label: 'AC', className: acCell }, 'Criterion', 'Check']} />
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
            </DataTable>
          )}
        </section>
      ) : null}
    </div>
  );
}
