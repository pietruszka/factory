import type { CSSProperties, ReactNode } from 'react';

import { Panel } from '../../components/panel';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH, purposeOf, span, stepLabel } from '../../format';
import { packLane } from './pack-lane';
import {
  axisRow, axisTrack, band, bar, caption, captionStack, contextLine, contextTrack, endMark, endWord, gap, gridline, heading, lane, laneGutter, laneKind, laneName,
  lanes, legend, legendAgent, legendCode, legendContext, legendFailed, legendHuman, marker, note, pill, pillCode, pillFailed,
  plot, tick, tickEnd, timeline, timelineHead, timelineMeta, timelineTitle, tip, tipTitle, track,
} from './run-detail.css';

const DOT = '\u00b7';
const BAND = 0.12;
const HATCH = 0.18;
const MIN_AXIS_MS = 1000;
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

interface Axis {
  start: number;
  end: number;
  scale: number;
  gapMs: number | null;
  waitStart: number | null;
  waitEnd: number | null;
}

interface LaneDraw {
  id: string;
  left: number;
  barRight: number;
  labelWidth: number;
  edge: boolean;
  node: (row: number) => ReactNode;
}

function finite(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function lastActivity(run: DetailRun): number | null {
  const stamps: (string | null)[] = [];
  for (const step of run.steps) stamps.push(step.started_at, step.ended_at);
  for (const mark of run.marks) stamps.push(mark.started_at, mark.ended_at);
  for (const approval of run.approvals) stamps.push(approval.approved_at);
  let max: number | null = null;
  for (const iso of stamps) {
    const ms = finite(iso);
    if (ms !== null && (max === null || ms > max)) max = ms;
  }
  return max;
}

function axisOf(run: DetailRun, showBand: boolean): Axis {
  const start = finite(run.started_at) ?? 0;
  const storedEnd = finite(run.ended_at);
  const activity = lastActivity(run);
  // shortcut: open bars end at the latest stored time, not the server clock, upgrade when a ticket draws the now line
  let end = storedEnd ?? activity ?? start;
  if (activity !== null && activity > end) end = activity;
  let gapMs: number | null = null;
  // shortcut: a tail breaks out when it is at least a minute and at least ten times the work, so a few seconds of bookkeeping stays on the scale
  if (storedEnd !== null && activity !== null && storedEnd > activity) {
    const work = Math.max(activity - start, 0);
    const tail = storedEnd - activity;
    if (tail >= 60_000 && tail >= work * 10) {
      end = Math.max(activity, start);
      gapMs = tail;
    }
  }
  if (end - start < MIN_AXIS_MS) end = start + MIN_AXIS_MS;
  const waitStart = showBand ? finite(run.approval_from) : null;
  const waitEnd = waitStart === null ? null : run.approval_ended_at !== null ? finite(run.approval_ended_at) : end;
  return { start, end, scale: gapMs === null ? 1 : 1 - HATCH, gapMs, waitStart, waitEnd: waitEnd ?? end };
}

function timeAt(t: number, axis: Axis): number {
  const spanMs = axis.end - axis.start;
  if (axis.waitStart === null || axis.waitEnd === null) return (t - axis.start) / spanMs;
  const before = Math.max(0, axis.waitStart - axis.start);
  const after = Math.max(0, axis.end - axis.waitEnd);
  const work = before + after;
  const left = work <= 0 ? 0 : (1 - BAND) * (before / work);
  if (t <= axis.waitStart) return before <= 0 ? 0 : left * ((t - axis.start) / before);
  if (t >= axis.waitEnd) {
    const right = 1 - BAND - left;
    return after <= 0 ? left + BAND : left + BAND + right * ((t - axis.waitEnd) / after);
  }
  const waitSpan = axis.waitEnd - axis.waitStart;
  return left + BAND * (waitSpan <= 0 ? 0 : (t - axis.waitStart) / waitSpan);
}

function visual(t: number, axis: Axis): number {
  return timeAt(t, axis) * axis.scale;
}

function axisLabel(offsetMs: number, spanMs: number): string {
  const seconds = Math.round(offsetMs / 1000);
  const spanSeconds = Math.max(Math.round(spanMs / 1000), 0);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (spanSeconds >= 3600) return `${hours}h ${minutes}m ${rest}s`;
  if (spanSeconds >= 60) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}

function gapText(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const days = Math.floor(seconds / 86400);
  if (days > 0) {
    const hours = Math.floor((seconds % 86400) / 3600);
    return `ended ${hours > 0 ? `${days}d ${hours}h` : `${days}d`} later, no events`;
  }
  return `ended ${axisLabel(ms, ms)} later, no events`;
}

function pct(value: number): string {
  return `${Math.min(Math.max(value, 0), 1) * 100}%`;
}

function along(fraction: number): string {
  return `calc(${laneGutter} + (100% - ${laneGutter}) * ${fraction})`;
}

function place(startIso: string | null, endIso: string | null, axis: Axis): { left: string; width: string } {
  const start = finite(startIso) ?? axis.start;
  const end = finite(endIso) ?? axis.end;
  const left = visual(Math.min(start, end), axis);
  const right = visual(Math.max(start, end), axis);
  return { left: pct(left), width: pct(right - left) };
}

function stepLane(role: string | null): LaneId | null {
  if (role === 'planner' || role === 'builder' || role === 'reviewer') return role;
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

function barState(status: string | null): 'done' | 'failed' | 'running' | null {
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

function barNode(step: Step, axis: Axis): LaneDraw | null {
  const state = barState(step.status);
  const id = step.step;
  if (state === null || id === null) return null;
  const attempt = step.attempt ?? 1;
  const prefix = `run-detail.timeline.bar.${id}-${attempt}`;
  const duration = span(step.started_at, step.ended_at);
  const showModel = (step.role === 'builder' || step.role === 'reviewer') && step.model !== null;
  const context = contextText(step.usage.context_used, step.usage.context_window);
  const tipContext = contextTip(step.usage.context_used, step.usage.context_window);
  const ratio = context === null || step.usage.context_window === null || step.usage.context_window <= 0
    ? 0
    : (step.usage.context_used ?? 0) / step.usage.context_window;
  const placed = place(step.started_at, state === 'running' || step.ended_at === null ? null : step.ended_at, axis);
  const left = Number.parseFloat(placed.left);
  const width = Number.parseFloat(placed.width);
  const showDuration = step.ended_at !== null && duration !== DASH;
  const cramped = width < CRAMP;
  const edge = left > EDGE;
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
  return {
    id: prefix,
    left,
    barRight: left + width,
    labelWidth: visible.length * CHAR,
    edge,
    node: (row) => (
      <div
        key={prefix}
        className={bar}
        data-testid={prefix}
        data-state={state}
        data-row={row}
        data-cramped={cramped ? '' : undefined}
        data-edge={edge ? 'end' : undefined}
        tabIndex={0}
        style={{ ...placed, top: row * ROW, '--tip-out': tipOut(width, visible.length * CHAR) } as CSSProperties}
      >
        <div className={state === 'failed' ? pillFailed : pill}>
          {cramped ? null : name}
          {context === null ? null : (
            <span className={contextTrack}>
              <span className={contextLine} style={{ width: pct(ratio) }} />
            </span>
          )}
        </div>
        <div className={captionStack}>
          {cramped ? <span className={caption}>{shortName}</span> : null}
          {cramped ? null : <span className={caption} data-testid={`${prefix}.purpose`}>{purpose}</span>}
          {cramped || context === null ? null : <span className={caption} data-testid={`${prefix}.context`}>{context}</span>}
        </div>
        <Tip id={`${prefix}.tip`} title={short} detail={tipDetail} context={tipContext} />
      </div>
    ),
  };
}

function codeBarNode(mark: Mark, axis: Axis, status: string | null): LaneDraw | null {
  const label = markerLabel(mark, status);
  if (label === null || mark.id === null) return null;
  const state = mark.status === 'failed' ? 'failed' : 'done';
  const prefix = `run-detail.timeline.bar.${mark.id}`;
  const duration = span(mark.started_at, mark.ended_at);
  const placed = place(mark.started_at, mark.ended_at, axis);
  const left = Number.parseFloat(placed.left);
  const width = Number.parseFloat(placed.width);
  const showDuration = duration !== DASH;
  const cramped = width < CRAMP;
  const edge = left > EDGE;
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
  const tipTitleText = withDuration(short, duration, showDuration);
  const visible = cramped ? withDuration(short, duration, showDuration) : '';
  return {
    id: prefix,
    left,
    barRight: left + width,
    labelWidth: visible.length * CHAR,
    edge,
    node: (row) => (
      <div
        key={prefix}
        className={bar}
        data-testid={prefix}
        data-state={state}
        data-row={row}
        data-cramped={cramped ? '' : undefined}
        data-edge={edge ? 'end' : undefined}
        tabIndex={0}
        style={{ ...placed, top: row * ROW, '--tip-out': tipOut(width, visible.length * CHAR) } as CSSProperties}
      >
        <div className={state === 'failed' ? pillFailed : pillCode}>
          {cramped ? null : name}
        </div>
        {cramped ? <div className={captionStack}><span className={caption}>{name}</span></div> : null}
        <Tip id={`${prefix}.tip`} title={tipTitleText} detail={label} context={null} />
      </div>
    ),
  };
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

function terminalAt(run: DetailRun, axis: Axis): { at: number; word: 'timeout' | 'refused' } | null {
  if (run.status !== 'timeout' && run.status !== 'refused') return null;
  if (axis.gapMs !== null) return null;
  const at = finite(run.ended_at);
  if (at === null) return null;
  // A one-second floor puts a 16ms refusal on the route marker, which already says refused.
  if (visual(at, axis) < 0.5) return null;
  return { at, word: run.status };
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
