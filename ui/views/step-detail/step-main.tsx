import type { RunStatus } from '../../../src/event-log/schema';
import { RUN_STATUSES } from '../../../src/event-log/schema';
import type { ScreenshotShot } from '../../hooks/use-screenshots';
import type { StepResponse } from '../../hooks/use-run-step';
import { DataTable, head as headVar } from '../../components/data-table';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { DASH, variant } from '../../format';
import { localClock, viewerZone } from './clock';
import { ScreenshotStrip } from './screenshot-strip';
import { outputLayout } from './output-layout';
import { PlanViewer } from './plan-viewer';
import { FilterOutputs } from './filter-outputs';
import { ReviewOutputs } from './review-outputs';
import { acCell, accentValue, code, countLine, countPair, criterion, deltaFigure, deltaRow, diffLine, fileKind, filePill, kicker, kickerInline, labelRow, liveDot, minus, minusInline, note, outputsBody, outputsCount, outputsFile, outputsLink, outputsMeta, outputsPad, pendingRow, pendingTitle, pendingWord, planCell, planRule, planStateAside, planStateRow, planStates, planTable, plus, plusInline, prose, reviewScope, rowAside, rowValue, sinceLine, skeleton, stack, stoppedTitle } from './step-detail.css';

const head = headVar.run;

type StepFiles = NonNullable<StepResponse['step']>;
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

function chipKind(status: string | null) {
  if (status !== null && (RUN_STATUSES as readonly string[]).includes(status)) return variant(status as RunStatus);
  return 'neutral' as const;
}

function promptFile(runId: string, step: string, attempt: string): string {
  return attempt === '1' ? `runs/${runId}/prompts/${step}.md` : `runs/${runId}/prompts/${step}-${attempt}.md`;
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 8)}..`;
}

function clockOf(value: string): string {
  const at = value.indexOf('T');
  const clock = at === -1 ? '' : value.slice(at + 1, at + 9);
  return /^\d{2}:\d{2}:\d{2}$/.test(clock) ? clock : value;
}

function approvalNode(outputs: PlanOutputs) {
  if (outputs.approval === 'approved') {
    return (
      <>
        <StatusBadge tone="ok" size="step" dot>approved</StatusBadge>{` · next: factory run ${outputs.ticket ?? ''}`}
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
        <div className={labelRow}>
          <span className={kickerInline}>Plan hash</span>
          <span className={rowValue} data-testid="step-detail.outputs.hash">{`sha256 ${shortHash(outputs.plan_hash)}`}</span>
        </div>
      )}
      <div className={labelRow}>
        <span className={kickerInline}>Approval</span>
        <span className={rowValue} data-testid="step-detail.outputs.approval">{approvalNode(outputs)}</span>
        <span className={rowAside} data-testid="step-detail.outputs.approval.meta">{approvalMeta(outputs)}</span>
      </div>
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
      <div className={labelRow}>
        <span className={kickerInline}>Diff · findings</span>
        <span className={rowValue} data-testid="step-detail.outputs.none">none for a plan step</span>
      </div>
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
      <div className={labelRow}>
        <span className={kickerInline}>Stop reason</span>
        <StatusBadge tone={chipKind(outputs.run_status)} size="step" dot testId="step-detail.outputs.run-status">{outputs.run_status ?? DASH}</StatusBadge>
        <span className={rowValue} data-testid="step-detail.outputs.exit-reason">{outputs.exit_reason ?? DASH}</span>
      </div>
      <div className={labelRow}>
        <span className={kickerInline}>Next</span>
        <span className={rowValue} data-testid="step-detail.outputs.next">{DASH}</span>
      </div>
      <div className={labelRow}>
        <span className={kickerInline}>Next command</span>
        <span className={outputs.next_command === null ? rowValue : accentValue} data-testid="step-detail.outputs.next-command">{outputs.next_command ?? DASH}</span>
      </div>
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

function renderOutputs(files: StepFiles, step: string, startedAt: string | null, runId: string) {
  const state = files.outputs.state;
  if (state === 'running') return <RunningOutputs startedAt={startedAt} pending={files.outputs.pending} />;
  if (state === 'stopped') return <StoppedOutputs outputs={files.outputs} />;
  if (state === 'no_changes') return <NoChanges />;
  const layout = outputLayout(step);
  if (layout === 'plan' && files.plan_outputs !== null) return <PlanCard outputs={files.plan_outputs} />;
  if (layout === 'review' && files.review_outputs !== null) return <ReviewOutputs outputs={files.review_outputs} runId={runId} />;
  if (layout === 'filter' && files.filter_outputs !== null) return <FilterOutputs outputs={files.filter_outputs} runId={runId} />;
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
  if (layout === 'filter' && files.filter_outputs !== null) return { text: 'review_filter event', marked: true };
  if (layout === 'tests' && files.test_outputs !== null) return { text: 'frozen-tests.json', marked: true };
  if (layout === 'build' && files.builder_outputs !== null) return { text: 'evidence/diff.patch', marked: true };
  if (files.diff !== null) return { text: 'evidence/diff.patch', marked: false };
  return null;
}

function RunTotal({ total }: { total: { files: number; added: number; removed: number } | null }) {
  if (total === null) return <>{'run total \u2013'}</>;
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

function ReviewFindings({ review }: { review: readonly string[] }) {
  if (review.length === 0) {
    return (
      <div className={labelRow}>
        <span className={kickerInline}>Review findings</span>
        <span className={rowValue} data-testid="step-detail.review.gap">none</span>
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
        ? <p className={reviewScope} data-testid="step-detail.outputs.frozen.missing">frozen list is missing</p>
        : tests.frozen.map((file) => (
          <div key={file.path} className={filePill}>
            <span className={outputsFile} data-testid={`step-detail.outputs.frozen.${file.path}`}>{file.path}</span>
            <span className={fileKind} data-testid={`step-detail.outputs.frozen.${file.path}.sha`}>{`sha256 ${shortHash(file.sha256)}`}</span>
          </div>
        ))}
      {tests.files === null ? null : (
        <>
          <p className={kicker} data-testid="step-detail.outputs.changed">this attempt</p>
          {tests.files.map((file) => (
            <div key={file.path} className={filePill}>
              <span className={outputsFile} data-testid={`step-detail.outputs.file.${file.path}`}>{file.path}</span>
              <span className={fileKind} data-testid={`step-detail.outputs.file.${file.path}.kind`}>{file.kind}</span>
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
      <div className={deltaRow}>
        <p className={outputsMeta}>{changedLine(built.changes.length)}</p>
        <p className={outputsMeta} data-testid="step-detail.outputs.run-total"><RunTotal total={built.run_total} /></p>
      </div>
      {built.changes.map((change) => (
        <div className={filePill} key={change.path}>
          <span className={outputsFile} data-testid={`step-detail.outputs.file.${change.path}`}>{change.path}</span>
          <span className={fileKind} data-testid={`step-detail.outputs.kind.${change.path}`}>{change.kind}</span>
        </div>
      ))}
      <ReviewFindings review={files.review} />
    </>
  );
}

export function StepMain({ files, step, attempt, startedAt, runId, strip, planSlice, onViewShots, onOpenShot }: {
  files: StepFiles;
  step: string;
  attempt: string;
  startedAt: string | null;
  runId: string;
  strip: { dir: string; shots: readonly ScreenshotShot[] } | null;
  /** False for flow F, which writes no plan.md. */
  planSlice: boolean;
  onViewShots: () => void;
  onOpenShot: (file: string) => void;
}) {
  const promptGap = files.gaps.find((gap) => gap === 'missing');
  const noteLine = headerNote(step, files);
  return (
    <div className={stack}>
      <section className={stack} id="request">
        <SectionHeader title="Request and prompt" variant="step">
          <p className={note}>{promptFile(runId, step, attempt)}</p>
        </SectionHeader>
        <Panel>
          {promptGap !== undefined
            ? <p className={code} data-testid="step-detail.prompt.gap">{promptGap}</p>
            : <p className={code} data-testid="step-detail.prompt.body">{files.prompt}</p>}
        </Panel>
      </section>
      <section className={stack}>
        <SectionHeader title="Outputs" variant="step">
          {noteLine === null ? null : (
            <p className={note} {...(noteLine.marked ? { 'data-testid': 'step-detail.outputs.note' } : {})}>{noteLine.text}</p>
          )}
        </SectionHeader>
        {files.outputs.state === 'stopped'
          ? (
            <Panel pad="stopped" tone="error">
              {renderOutputs(files, step, startedAt, runId)}
              {step === 'plan' ? (
                <PlanViewer plan={files.plan_md} outputs={files.plan_outputs} promptPath={promptFile(runId, step, attempt)} />
              ) : null}
            </Panel>
          )
          : (
            <Panel className={outputsPad}>
              {renderOutputs(files, step, startedAt, runId)}
              {step === 'plan' ? (
                <PlanViewer plan={files.plan_md} outputs={files.plan_outputs} promptPath={promptFile(runId, step, attempt)} />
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
      {planSlice ? (
        <section className={stack} id="plan-slice">
          <SectionHeader title="Plan slice" variant="step">
            {files.gaps.includes('plan.md')
              ? <p className={note} data-testid="step-detail.plan.gap">plan.md</p>
              : <p className={note}>plan.md · AC-to-check map</p>}
          </SectionHeader>
          {files.plan.length === 0 ? null : (
            <DataTable density="run" tableClassName={planTable}>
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
            </DataTable>
          )}
        </section>
      ) : null}
    </div>
  );
}
