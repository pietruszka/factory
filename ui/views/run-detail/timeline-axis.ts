import type { DetailRun } from '../../hooks/use-run-detail';

/** The share of the axis an approval wait takes, however long it was. */
export const BAND = 0.12;
/** The share of the axis kept for a long tail with no events. */
export const HATCH = 0.18;
const MIN_AXIS_MS = 1000;

type AxisRun = Pick<DetailRun, 'started_at' | 'ended_at' | 'approval_from' | 'approval_ended_at'> & {
  steps: readonly Pick<DetailRun['steps'][number], 'started_at' | 'ended_at'>[];
  marks: readonly Pick<DetailRun['marks'][number], 'started_at' | 'ended_at'>[];
  approvals: readonly Pick<DetailRun['approvals'][number], 'approved_at'>[];
};

export interface Axis {
  start: number;
  end: number;
  scale: number;
  gapMs: number | null;
  waitStart: number | null;
  waitEnd: number | null;
}

function finite(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function lastActivity(run: AxisRun): number | null {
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

export function axisOf(run: AxisRun, showBand: boolean): Axis {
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

export function visual(t: number, axis: Axis): number {
  return timeAt(t, axis) * axis.scale;
}

export function axisLabel(offsetMs: number, spanMs: number): string {
  const seconds = Math.round(offsetMs / 1000);
  const spanSeconds = Math.max(Math.round(spanMs / 1000), 0);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (spanSeconds >= 3600) return `${hours}h ${minutes}m ${rest}s`;
  if (spanSeconds >= 60) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}

export function gapText(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const days = Math.floor(seconds / 86400);
  if (days > 0) {
    const hours = Math.floor((seconds % 86400) / 3600);
    return `ended ${hours > 0 ? `${days}d ${hours}h` : `${days}d`} later, no events`;
  }
  return `ended ${axisLabel(ms, ms)} later, no events`;
}

export function pct(value: number): string {
  return `${Math.min(Math.max(value, 0), 1) * 100}%`;
}

export function place(startIso: string | null, endIso: string | null, axis: Axis): { left: string; width: string } {
  const start = finite(startIso) ?? axis.start;
  const end = finite(endIso) ?? axis.end;
  const left = visual(Math.min(start, end), axis);
  const right = visual(Math.max(start, end), axis);
  return { left: pct(left), width: pct(right - left) };
}

export function terminalAt(run: Pick<DetailRun, 'status' | 'ended_at'>, axis: Axis): { at: number; word: 'timeout' | 'refused' } | null {
  if (run.status !== 'timeout' && run.status !== 'refused') return null;
  if (axis.gapMs !== null) return null;
  const at = finite(run.ended_at);
  if (at === null) return null;
  // A one-second floor puts a 16ms refusal on the route marker, which already says refused.
  if (visual(at, axis) < 0.5) return null;
  return { at, word: run.status };
}
