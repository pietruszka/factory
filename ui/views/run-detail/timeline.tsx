import type { ReactNode } from 'react';

import type { DetailRun } from '../../hooks/use-run-detail';
import { purposeOf, span } from './steps';
import { band, bar, contextLine, lane, lanes, marker, note, plot, timeline, timelineMeta, track } from './run-detail.css';

const DASH = '\u2013';
const DOT = '\u00b7';
const BAND = 0.12;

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
  waitStart: number | null;
  waitEnd: number | null;
}

function finite(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function latestMs(run: DetailRun, fallback: number): number {
  const stamps = [run.started_at, run.ended_at, run.approval_from];
  for (const step of run.steps) stamps.push(step.started_at, step.ended_at);
  for (const mark of run.marks) stamps.push(mark.started_at, mark.ended_at);
  for (const approval of run.approvals) stamps.push(approval.approved_at);
  let max = fallback;
  for (const iso of stamps) {
    const ms = finite(iso);
    if (ms !== null && ms > max) max = ms;
  }
  return max;
}

function axisOf(run: DetailRun, showBand: boolean): Axis {
  const start = finite(run.started_at) ?? 0;
  const storedEnd = finite(run.ended_at);
  // shortcut: open bars end at the latest stored time, not the server clock, until FAC-108
  const end = storedEnd ?? latestMs(run, start);
  const waitStart = showBand ? finite(run.approval_from) : null;
  const approved = run.approvals[run.approvals.length - 1];
  const waitEnd = waitStart === null ? null : run.approval_wait !== null ? finite(approved?.approved_at ?? null) : end;
  return { start, end: end > start ? end : start + 1, waitStart, waitEnd: waitEnd ?? end };
}

function visual(t: number, axis: Axis): number {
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

function pct(value: number): string {
  return `${Math.min(Math.max(value, 0), 1) * 100}%`;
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

function markerLabel(mark: Mark): string | null {
  if (mark.type === 'route' && mark.flow !== null && mark.tier !== null) return `route ${DOT} ${mark.flow} ${DOT} ${mark.tier}`;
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

function barState(status: string | null): 'done' | 'failed' | 'running' | null {
  if (status === 'done' || status === 'failed' || status === 'running') return status;
  return null;
}

function barNode(step: Step, axis: Axis): ReactNode {
  const state = barState(step.status);
  const id = step.step;
  if (state === null || id === null) return null;
  const attempt = step.attempt ?? 1;
  const prefix = `run-detail.timeline.bar.${id}-${attempt}`;
  const duration = span(step.started_at, step.ended_at);
  const showModel = (step.role === 'builder' || step.role === 'reviewer') && step.model !== null;
  const context = contextText(step.usage.context_used, step.usage.context_window);
  const ratio = context === null || step.usage.context_window === null || step.usage.context_window <= 0
    ? 0
    : (step.usage.context_used ?? 0) / step.usage.context_window;
  return (
    <div key={prefix} className={bar} data-testid={prefix} data-state={state} style={place(step.started_at, state === 'running' || step.ended_at === null ? null : step.ended_at, axis)}>
      <span data-testid={`${prefix}.step`}>{id}</span>
      {showModel ? <span data-testid={`${prefix}.model`}>{step.model}</span> : null}
      <span data-testid={`${prefix}.purpose`}>{purposeOf(id, step.purpose)}</span>
      {step.ended_at !== null && duration !== DASH ? <span data-testid={`${prefix}.duration`}>{duration}</span> : null}
      {context === null ? null : <span className={contextLine} data-testid={`${prefix}.context`} style={{ width: pct(ratio) }}>{context}</span>}
    </div>
  );
}

function markerNode(mark: Mark, axis: Axis): ReactNode {
  const label = markerLabel(mark);
  if (label === null || mark.id === null) return null;
  const prefix = `run-detail.timeline.marker.${mark.id}`;
  return (
    <div key={prefix} className={marker} data-testid={prefix} data-state="point" data-tone={mark.status === 'failed' ? 'failed' : undefined} style={{ left: place(mark.started_at, mark.started_at, axis).left }}>
      <span data-testid={`${prefix}.label`}>{label}</span>
    </div>
  );
}

export function Timeline({ run }: { run: DetailRun }) {
  const showBand = run.approval_wait !== null || run.status === 'awaiting_approval';
  const axis = axisOf(run, showBand);
  const bandLeft = axis.waitStart === null ? pct(1 - BAND) : pct(visual(axis.waitStart, axis));
  const laneNodes = LANE_ROWS.map((row) => {
    const items = [
      ...run.steps.filter((step) => stepLane(step.role) === row.id).map((step) => barNode(step, axis)),
      ...run.marks.filter((mark) => markLane(mark.type) === row.id).map((mark) => markerNode(mark, axis)),
    ];
    const children = [
      <span key="label" data-testid={`run-detail.timeline.lane.${row.id}.label`}>{row.id}</span>,
      <span key="kind" data-testid={`run-detail.timeline.lane.${row.id}.kind`}>{row.kind}</span>,
      <div key="track" className={track}>{items}</div>,
    ];
    return <div key={row.id} className={lane} data-testid={`run-detail.timeline.lane.${row.id}`} data-kind={row.kind}>{children}</div>;
  });
  return (
    <section className={timeline}>
      <p className={timelineMeta} data-testid="run-detail.timeline.subtitle">{run.duration}</p>
      <div className={timelineMeta}>
        <span data-testid="run-detail.timeline.axis.start">0m</span>
        <span data-testid="run-detail.timeline.axis.end">{run.duration}</span>
      </div>
      <div className={timelineMeta}>
        <span data-testid="run-detail.timeline.legend.agent-step">agent step</span>
        <span data-testid="run-detail.timeline.legend.code-step">code step</span>
        <span data-testid="run-detail.timeline.legend.failed">failed</span>
        <span data-testid="run-detail.timeline.legend.human-wait">human wait</span>
        <span data-testid="run-detail.timeline.legend.context-used">context used</span>
      </div>
      {showBand ? <p className={note} data-testid="run-detail.timeline.axis.note">axis compressed</p> : null}
      <div className={plot}>
        {showBand ? <div className={band} data-testid="run-detail.timeline.band" style={{ left: bandLeft }}>{run.approval_wait === null ? 'awaiting approval' : `awaiting approval ${run.approval_wait}`}</div> : null}
        <div className={lanes} data-testid="run-detail.timeline.lanes">{laneNodes}</div>
      </div>
    </section>
  );
}
