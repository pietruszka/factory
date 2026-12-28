import type { ReactNode } from 'react';

import { EmptyPanel } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH, runTicket } from '../../format';
import { CheckCard } from './check-card';
import { LabelRow } from './label-row';
import { drawingBefore, MockupGrid, mockupGap, type Mockup } from './mockup-grid';
import { OutputGroup } from './output-group';
import { RefineHead } from './refine-head';
import { StripHeader } from './strip-header';
import { filterChip, filterTags, grillLine, grillTitle, kickerInline, mockupCard, mockupStrip, note } from './step-detail.css';

function overlapCount(count: number | null): string {
  if (count === null) return 'overlaps not recorded';
  return count === 1 ? '1 overlap' : `${String(count)} overlaps`;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <LabelRow label={label} variant="card"><div data-testid={`step-detail.mockup.answering.${label.toLowerCase()}`}>{children}</div></LabelRow>;
}

/** One line of the overlap check, `<frame path>: "<layer>" overlaps "<layer>"`. */
function Overlap({ line }: { line: string }) {
  const at = line.indexOf(': "');
  return (
    <p className={filterTags}>
      <span className={kickerInline}>Overlap</span>
      {at < 0 ? null : <code className={filterChip}>{line.slice(0, at)}</code>}
      <span className={grillLine}>{at < 0 ? line : line.slice(at + 2)}</span>
    </p>
  );
}

function Answering({ outputs, ticket, step }: { outputs: Mockup; ticket: string; step: string }) {
  const { answering, drawings } = outputs;
  if (answering === null) {
    return <EmptyPanel title="The request is not known" why="The saved prompt of this step is missing, or does not hold the note and the comments." testId="step-detail.mockup.answering.gap" />;
  }
  const { note: asked, comments, overlaps } = answering;
  const revision = asked !== null || comments !== 0;
  const before = drawingBefore(drawings, step);
  return (
    <Panel radius="table" pad="finding" className={mockupCard}>
      {revision ? (
        <>
          <Row label="Note"><p className={grillTitle}>{asked ?? 'no note'}</p></Row>
          <Row label="From">
            <p className={grillLine}>{`factory resume ${ticket} --changes${asked === null ? '' : ' --note "\u2026"'} \u00b7 open FigCraft comments: ${comments === null ? 'not readable' : String(comments)}`}</p>
          </Row>
        </>
      ) : <Row label="Note"><p className={grillTitle}>first drawing · it answered no changes</p></Row>}
      {before === undefined ? null : (
        <Row label="Fix">
          <p className={filterTags}>
            <code className={filterChip}>{before.step}</code>
            <span className={grillLine}>{`found ${overlapCount(before.overlaps)}, so ${step} redrew it`}</span>
          </p>
          {overlaps?.map((line, index) => <Overlap key={index} line={line} />)}
        </Row>
      )}
    </Panel>
  );
}

/** The Outputs card of the drawing that exported a mockup version. */
export function MockupOutputs({ outputs, run, step, onViewAll, onOpen }: {
  outputs: Mockup;
  run: DetailRun;
  step: string;
  onViewAll: () => void;
  onOpen: (file: string) => void;
}) {
  const gap = mockupGap(outputs);
  if (gap !== null) return <EmptyPanel title={gap.title} why={gap.why} testId="step-detail.mockup.gap" />;
  const { pngs, drawings } = outputs;
  const version = outputs.version_name ?? DASH;
  const total = String(pngs.length);
  const first = pngs.slice(0, 3);
  return (
    <>
      <RefineHead runId={run.run_id} screen="mockup">{`saved version ${version} \u00b7 ${total} PNG \u00b7 overlap check passed`}</RefineHead>
      <OutputGroup title="Answering" about="what this version was asked to change">
        <Answering outputs={outputs} ticket={runTicket(run)} step={step} />
      </OutputGroup>
      <OutputGroup title="Overlap check" about="sibling layers · checked by factory after drawing">
        <CheckCard title={`0 overlapping layers in ${total} frames`} testId="step-detail.mockup.check" className={mockupCard}>
          {drawings.map((drawing) => (
            <p key={drawing.step} className={grillLine} data-testid={`step-detail.mockup.drawing.${drawing.step}`}>
              {`${drawing.step} \u00b7 ${overlapCount(drawing.overlaps)} \u00b7 ${drawing.sent_back_to === null ? `saved ${version} and exported the PNGs` : `sent back to ${drawing.sent_back_to}`}`}
            </p>
          ))}
        </CheckCard>
      </OutputGroup>
      <OutputGroup title="PNG exports" about={`mockup/ \u00b7 version ${version}`}>
        <div className={mockupStrip}>
          <StripHeader line={`${String(first.length)} of ${total} \u00b7 version ${version}`} lineClass={note} total={pngs.length} testId="step-detail.mockup" onViewAll={onViewAll} />
          <MockupGrid pngs={first} version={version} onOpen={onOpen} />
        </div>
      </OutputGroup>
    </>
  );
}
