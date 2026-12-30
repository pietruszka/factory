import type { CSSProperties, ReactNode } from 'react';

import { Panel } from '../../components/panel';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH, purposeOf, span, stepLabel } from '../../format';
import { packLane } from './pack-lane';
import { axisLabel, axisOf, BAND, gapText, HATCH, pct, place, terminalAt, visual, type Axis } from './timeline-axis';
import {
  axisRow, axisTrack, band, bar, caption, captionStack, contextLine, contextTrack, endMark, endWord, gap, gridline, heading, lane, laneGutter, laneKind, laneName,
  lanes, legend, legendAgent, legendCode, legendContext, legendFailed, legendHuman, marker, note, pill, pillCode, pillFailed,
  plot, tick, tickEnd, timeline, timelineHead, timelineMeta, timelineTitle, tip, tipTitle, track,
} from './run-detail.css';

const DOT = '\u00b7';
const ROW = 48;
const EDGE = 72;
const CRAMP = 10;
// shortcut: caption width is label.length * 0.55 percent of the track, not a measured DOM width. Upgrade when a ticket measures the track.
const CHAR = 0.55;

const LANE_ROWS = [
  { id: 'router', kind: 'code' },
  { id: 'planner', kind: 'agent' },
  { id: 'builder', kind: 'agent' },
  { id: 'gates', kind: 'code' },
  { id: 'verifiers', kind: 'code' },
  { id: 'reviewer', kind: 'agent' },
] as const;

type LaneId = (typeof LANE_ROWS)[number]['id'];
type Mark = DetailRun['marks'][number];
type Step = DetailRun['steps'][number];

interface LaneDraw {
  id: string;
  left: number;
  barRight: number;
  labelWidth: number;
  edge: boolean;
  node: (row: number) => ReactNode;
}

function along(fraction: number): string {
  return `calc(${laneGutter} + (100% - ${laneGutter}) * ${fraction})`;
}

function stepLane(role: string | null): LaneId | null {
  if (role === 'planner' || role === 'builder' || role === 'reviewer') return role;
  if (role === 'explorer') return 'reviewer';
  return null;
}

function markLane(type: string): LaneId | null {
  if (type === 'route' || type === 'draft_pr') return 'router';
  if (type === 'gate') return 'gates';
  if (type === 'verifier') return 'verifiers';
  return null;
}

function markerLabel(mark: Mark, status: string | null): string | null {
  if (mark.type === 'route' && mark.flow !== null && mark.tier !== null) {
    return status === 'refused' ? `route ${DOT} ${mark.flow} ${DOT} ${mark.tier} ${DOT} refused` : `route ${DOT} ${mark.flow} ${DOT} ${mark.tier}`;
  }
  if (mark.type === 'gate' && mark.command !== null) {
    return mark.status === null ? `gate ${mark.command}` : `gate ${mark.command} ${DOT} ${mark.status}`;
  }
  if (mark.type === 'verifier' && mark.verifier !== null && mark.outcome !== null) {
    return `verifier ${mark.verifier} ${DOT} ${mark.outcome}`;
  }
  if (mark.type === 'draft_pr' && mark.number !== null) return `open_pr \u2192 PR #${mark.number}`;
  return null;
}

function contextText(used: number | null, window: number | null): string | null {
  if (window === null || !Number.isInteger(window) || window <= 0) return null;
  if (used === null || !Number.isInteger(used) || used < 0) return null;
  return `${used} / ${window}`;
}

function contextTip(used: number | null, window: number | null): string | null {
  if (contextText(used, window) === null || used === null || window === null) return null;
  return `${used.toLocaleString('en-US')} / ${window.toLocaleString('en-US')} ctx`;
}

function barState(status: string): 'done' | 'failed' | 'running' | null {
  if (status === 'done' || status === 'failed' || status === 'running') return status;
  return null;
}

function drawsCodeBar(mark: Mark): boolean {
  return (mark.type === 'route' || mark.type === 'gate' || mark.type === 'verifier')
    && mark.started_at !== null
    && mark.ended_at !== null;
}

function gateShort(command: string): string {
  const token = command.trim().split(/\s+/).at(-1);
  return token === undefined || token === '' ? command : token;
}

function withDuration(label: string, duration: string, show: boolean): string {
  return show ? `${label} ${DOT} ${duration}` : label;
}

function tipOut(width: number, labelWidth: number): string {
  if (width <= 0 || labelWidth <= width) return '0';
  return String((labelWidth - width) / width);
}

function Tip({ id, title, detail, context }: { id: string; title: string; detail: string; context: string | null }) {
  return (
    <span className={tip} data-testid={id}>
      <span className={tipTitle}>{title}</span>
      {detail === '' ? null : <span>{detail}</span>}
      {context === null ? null : <span>{context}</span>}
    </span>
  );
}

function isCramped(placed: ReturnType<typeof place>): boolean {
  return Number.parseFloat(placed.width) < CRAMP;
}

/** One bar on a lane: its place, its state, its pill, the captions under it and its tip. */
function barDraw({ id, placed, state, look, visible, pillBody, captions, tip: tipNode }: {
  id: string;
  placed: ReturnType<typeof place>;
  state: 'done' | 'failed' | 'running';
  look: string;
  /** The longest line drawn outside the pill. Its length is the room the bar needs. */
  visible: string;
  pillBody: ReactNode;
  captions: ReactNode;
  tip: ReactNode;
}): LaneDraw {
  const left = Number.parseFloat(placed.left);
  const width = Number.parseFloat(placed.width);
  const labelWidth = visible.length * CHAR;
  const edge = left > EDGE;
  return {
    id,
    left,
    barRight: left + width,
    labelWidth,
    edge,
    node: (row) => (
      <div
        key={id}
        className={bar}
        data-testid={id}
        data-state={state}
        data-row={row}
        data-cramped={isCramped(placed) ? '' : undefined}
        data-edge={edge ? 'end' : undefined}
        tabIndex={0}
        style={{ ...placed, top: row * ROW, '--tip-out': tipOut(width, labelWidth) } as CSSProperties}
      >
        <div className={state === 'failed' ? pillFailed : look}>{pillBody}</div>
        {captions === null ? null : <div className={captionStack}>{captions}</div>}
        {tipNode}
      </div>
    ),
  };
}

function barNode(step: Step, axis: Axis): LaneDraw | null {
  const state = barState(step.status);
  const id = step.step;
  if (state === null) return null;
  const prefix = `run-detail.timeline.bar.${id}-${step.attempt}`;
  const duration = span(step.started_at, step.ended_at);
  const showModel = (step.role === 'builder' || step.role === 'reviewer' || step.role === 'explorer') && step.model !== null;
  const context = contextText(step.usage.context_used, step.usage.context_window);
  const tipContext = contextTip(step.usage.context_used, step.usage.context_window);
  const ratio = context === null || step.usage.context_window === null || step.usage.context_window <= 0
    ? 0
    : (step.usage.context_used ?? 0) / step.usage.context_window;
  const placed = place(step.started_at, state === 'running' || step.ended_at === null ? null : step.ended_at, axis);
  const showDuration = step.ended_at !== null && duration !== DASH;
  const cramped = isCramped(placed);
  const purpose = purposeOf(id, step.purpose);
  const short = withDuration(stepLabel(id, step.attempt), duration, showDuration);
  const shortName = (
    <>
      <span data-testid={`${prefix}.step`}>{stepLabel(id, step.attempt)}</span>
      {showDuration ? <span aria-hidden="true">{' · '}</span> : null}
      {showDuration ? <span data-testid={`${prefix}.duration`}>{duration}</span> : null}
    </>
  );
  const name = (
    <>
      {shortName}
      {showModel ? <span aria-hidden="true">{' · '}</span> : null}
      {showModel ? <span data-testid={`${prefix}.model`}>{step.model}</span> : null}
    </>
  );
  const tipDetail = showModel && step.model !== null ? `${step.model} ${DOT} ${purpose}` : purpose;
  const visible = cramped ? short : [purpose, context ?? ''].reduce((best, line) => (line.length > best.length ? line : best), '');
  return barDraw({
    id: prefix,
    placed,
    state,
    look: pill,
    visible,
    pillBody: (
      <>
        {cramped ? null : name}
        {context === null ? null : (
          <span className={contextTrack}>
            <span className={contextLine} style={{ width: pct(ratio) }} />
          </span>
        )}
      </>
    ),
    captions: cramped ? <span className={caption}>{shortName}</span> : (
      <>
        <span className={caption} data-testid={`${prefix}.purpose`}>{purpose}</span>
        {context === null ? null : <span className={caption} data-testid={`${prefix}.context`}>{context}</span>}
      </>
    ),
    tip: <Tip id={`${prefix}.tip`} title={short} detail={tipDetail} context={tipContext} />,
  });
}

function codeBarNode(mark: Mark, axis: Axis, status: string | null): LaneDraw | null {
  const label = markerLabel(mark, status);
  if (label === null || mark.id === null) return null;
  const state = mark.status === 'failed' ? 'failed' : 'done';
  const prefix = `run-detail.timeline.bar.${mark.id}`;
  const duration = span(mark.started_at, mark.ended_at);
  const placed = place(mark.started_at, mark.ended_at, axis);
  const showDuration = duration !== DASH;
  const cramped = isCramped(placed);
  const short = mark.type === 'gate' && mark.command !== null
    ? gateShort(mark.command)
    : mark.type === 'verifier' && mark.verifier !== null && mark.outcome !== null
      ? `${mark.verifier} ${DOT} ${mark.outcome}`
      : label;
  const shown = cramped ? short : label;
  const name = (
    <>
      <span data-testid={`${prefix}.label`}>{shown}</span>
      {showDuration ? <span aria-hidden="true">{' · '}</span> : null}
      {showDuration ? <span data-testid={`${prefix}.duration`}>{duration}</span> : null}
    </>
  );
  const titled = withDuration(short, duration, showDuration);
  return barDraw({
    id: prefix,
    placed,
    state,
    look: pillCode,
    visible: cramped ? titled : '',
    pillBody: cramped ? null : name,
    captions: cramped ? <span className={caption}>{name}</span> : null,
    tip: <Tip id={`${prefix}.tip`} title={titled} detail={label} context={null} />,
  });
}

function markerDraw(mark: Mark, axis: Axis, status: string | null): LaneDraw | null {
  const label = markerLabel(mark, status);
  if (label === null || mark.id === null) return null;
  const leftPct = place(mark.started_at, mark.started_at, axis).left;
  const left = Number.parseFloat(leftPct);
  const prefix = `run-detail.timeline.marker.${mark.id}`;
  const edge = left > EDGE;
  return {
    id: prefix,
    left,
    barRight: left,
    labelWidth: label.length * CHAR,
    edge,
    node: (row) => (
      <div
        key={prefix}
        className={marker}
        data-testid={prefix}
        data-state="point"
        data-row={row}
        data-tone={mark.status === 'failed' ? 'failed' : undefined}
        data-edge={edge ? 'end' : undefined}
        tabIndex={0}
        style={{ left: leftPct, top: 6 + row * ROW }}
      >
        <span data-testid={`${prefix}.label`}>{label}</span>
        <Tip id={`${prefix}.tip`} title={label} detail="" context={null} />
      </div>
    ),
  };
}

export function Timeline({ run }: { run: DetailRun }) {
  const showBand = run.approval_wait !== null || run.status === 'awaiting_approval';
  const axis = axisOf(run, showBand);
  const spanMs = axis.end - axis.start;
  const bandAt = axis.waitStart === null ? (1 - BAND) * axis.scale : visual(axis.waitStart, axis);
  const terminal = terminalAt(run, axis);
  const laneNodes = LANE_ROWS.map((row) => {
    const laneMarks = run.marks.filter((mark) => markLane(mark.type) === row.id);
    const draws = [
      ...run.steps.filter((step) => stepLane(step.role) === row.id).map((step) => barNode(step, axis)),
      ...laneMarks.filter(drawsCodeBar).map((mark) => codeBarNode(mark, axis, run.status)),
      ...laneMarks.filter((mark) => !drawsCodeBar(mark)).map((mark) => markerDraw(mark, axis, run.status)),
    ].filter((item) => item !== null);
    const packed = packLane(draws);
    const rowOf = new Map(packed.items.map((item) => [item.id, item.row]));
    const items = draws.map((item) => item.node(rowOf.get(item.id) ?? 0));
    const children = [
      <span key="name" className={laneName}>
        <span data-testid={`run-detail.timeline.lane.${row.id}.label`}>{row.id}</span>
        <span className={laneKind} data-testid={`run-detail.timeline.lane.${row.id}.kind`}>{row.kind}</span>
      </span>,
      <div
        key="track"
        className={track}
        data-testid={`run-detail.timeline.lane.${row.id}.track`}
        data-rows={packed.rows}
        style={{ height: packed.rows * ROW }}
      >
        {items}
      </div>,
    ];
    return <div key={row.id} className={lane} data-testid={`run-detail.timeline.lane.${row.id}`} data-kind={row.kind}>{children}</div>;
  });
  // shortcut: bars and markers stay plain until the step hash and the gates tab exist
  return (
    <Panel as="section" pad="timeline" radius="panel" className={timeline}>
      <div className={timelineHead}>
        <p className={timelineTitle}>
          <span className={heading}>Timeline</span>
          <span className={timelineMeta}>1 lane per role · 0 → <span data-testid="run-detail.timeline.subtitle">{axisLabel(spanMs, spanMs)}</span></span>
        </p>
        <div className={legend}>
          <span className={legendAgent} data-testid="run-detail.timeline.legend.agent-step">agent step</span>
          <span className={legendCode} data-testid="run-detail.timeline.legend.code-step">code step</span>
          <span className={legendFailed} data-testid="run-detail.timeline.legend.failed">failed</span>
          <span className={legendHuman} data-testid="run-detail.timeline.legend.human-wait">human wait</span>
          <span className={legendContext} data-testid="run-detail.timeline.legend.context-used">context used</span>
        </div>
      </div>
      <div className={plot}>
        <div className={axisRow}>
          <span />
          <div className={axisTrack}>
            <span className={tick} data-testid="run-detail.timeline.axis.start" style={{ left: 0 }}>{axisLabel(0, spanMs)}</span>
            <span className={`${tick} ${tickEnd}`} data-testid="run-detail.timeline.axis.end" style={{ left: pct(axis.scale) }}>{axisLabel(spanMs, spanMs)}</span>
          </div>
        </div>
        <span className={gridline} style={{ left: along(0) }} />
        {axis.gapMs === null ? <span className={gridline} style={{ left: along(1) }} /> : null}
        {axis.gapMs === null ? null : <div className={gap} data-testid="run-detail.timeline.gap" style={{ left: along(axis.scale), width: `calc((100% - ${laneGutter}) * ${HATCH})` }}>{gapText(axis.gapMs)}</div>}
        {terminal === null ? null : (
          <div className={endMark} data-testid="run-detail.timeline.end" data-tone={terminal.word} style={{ left: along(visual(terminal.at, axis)) }}>
            <span className={endWord}>{terminal.word}</span>
          </div>
        )}
        {showBand ? <div className={band} data-testid="run-detail.timeline.band" style={{ left: along(bandAt), width: `calc((100% - ${laneGutter}) * ${BAND * axis.scale})` }}>{run.approval_ended_at !== null && run.approval_wait !== null ? <>awaiting approval <wbr />{run.approval_wait}</> : 'awaiting approval'}</div> : null}
        {showBand ? <p className={note} data-testid="run-detail.timeline.axis.note" style={{ left: along(bandAt), width: `calc((100% - ${laneGutter}) * ${BAND * axis.scale})` }}>axis compressed</p> : null}
        <div className={lanes} data-testid="run-detail.timeline.lanes">{laneNodes}</div>
      </div>
    </Panel>
  );
}
