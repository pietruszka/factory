import type { Config } from '../config/schema.js';
import { FactoryError } from '../platform/errors.js';
import { jsonNumber } from '../platform/json.js';
import { readPayload } from '../event-log/payloads.js';
import type { RunStateContext } from '../run-state/context.js';
import { PHASES } from '../run-state/transition.js';
import { formatUsd } from './format.js';
import type { FlowCaps } from './types.js';

export interface CheckCapsOptions extends Pick<RunStateContext, 'deps' | 'reader'> {
  runId: string;
  /** The flow's wall-clock cap in minutes. */
  minutes: number;
}

export type CapVerdict =
  | { kind: 'within'; spentUsd: number; elapsedMs: number }
  | { kind: 'budget'; spentUsd: number; capUsd: number; elapsedMs: number; next: string }
  | { kind: 'timeout'; spentUsd: number; capMinutes: number; elapsedMs: number; next: string };

export const MINUTE_MS = 60_000;

/** The dollar and minute caps of a flow from the merged config. An unknown flow is `unknown_flow`. */
export function flowCaps(caps: Config['caps'], flow: string): FlowCaps {
  // SAFETY: Object.hasOwn confirmed flow is an own key of caps, so it is a keyof Config['caps'].
  const found = Object.hasOwn(caps, flow) ? caps[flow as keyof Config['caps']] : undefined;
  if (found === undefined) {
    throw new FactoryError({
      code: 'unknown_flow',
      message: `Flow ${flow} has no caps in the config.`,
      where: `caps.${flow}`,
      next: `Use one of the flows with caps: ${Object.keys(caps).join(', ')}.`,
      exitCode: 2,
    });
  }
  return { usd: found.usd, minutes: found.minutes };
}

function budgetNext(ticket: string, spentUsd: number, capUsd: number): string {
  return `The run spent ${formatUsd(spentUsd)} and reached its ${formatUsd(capUsd)} cap. The worktree is kept. To continue, raise the cap explicitly: factory resume ${ticket} --cap '+$2'.`;
}

function timeoutNext(ticket: string, elapsedMs: number, capMinutes: number): string {
  return `The run used ${Math.floor(elapsedMs / MINUTE_MS)} min and reached its ${capMinutes} min wall-clock cap. The worktree is kept. To continue, raise the wall-clock cap explicitly: factory resume ${ticket} --minutes +15.`;
}

/** The dollars spent by every attempt of the run: the sum of the events that carry a `cost_usd`. */
export function spentUsdOf(reader: RunStateContext['reader'], runId: string): number {
  return Number(
    reader.query('SELECT SUM(cost_usd) AS total FROM events WHERE run_id = ? AND cost_usd IS NOT NULL', runId)[0]?.total ?? 0,
  );
}

const runNotFound = (runId: string): FactoryError =>
  new FactoryError({
    code: 'run_not_found',
    message: `There is no run ${runId} in the event log.`,
    where: runId,
    next: 'Pass the run_id of a run that was recorded in the event log.',
    exitCode: 2,
  });

/** Milliseconds from each `run_status` event whose `to` is not a phase until the next one whose `to` is. */
function stoppedMs(reader: RunStateContext['reader'], runId: string, now: number): number {
  let total = 0;
  let stoppedAt: number | undefined;
  for (const row of reader.query('SELECT started_at, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id', runId, 'run_status')) {
    const at = Date.parse(String(row.started_at));
    if (!Number.isFinite(at)) continue;
    const { to } = readPayload(row, 'run_status');
    if (PHASES.some((phase) => phase === to)) {
      if (stoppedAt !== undefined) total += at - stoppedAt;
      stoppedAt = undefined;
    } else {
      stoppedAt ??= at;
    }
  }
  return stoppedAt === undefined ? total : total + now - stoppedAt;
}

/** The whole minutes granted by `resumed` events (`--minutes`). */
function addedMinutes(reader: RunStateContext['reader'], runId: string): number {
  let total = 0;
  for (const row of reader.query('SELECT payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id', runId, 'resumed')) {
    total += readPayload(row, 'resumed').minutes_added ?? 0;
  }
  return total;
}

interface WallClockInput extends Pick<RunStateContext, 'deps' | 'reader'> {
  runId: string;
}

export interface WallClock {
  /** Milliseconds spent in a phase: since `runs.started_at`, without the time from a stop until the next phase. */
  elapsedMs: number;
  /** Whole minutes summed from `resumed` payloads. */
  addedMinutes: number;
}

/** A run that never stopped and was never resumed has `deps.now()` minus `runs.started_at`. */
export function wallClock({ deps, reader, runId }: WallClockInput): WallClock {
  const now = deps.now();
  const run = reader.query('SELECT started_at FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) throw runNotFound(runId);
  return {
    elapsedMs: now - Date.parse(String(run.started_at)) - stoppedMs(reader, runId, now),
    addedMinutes: addedMinutes(reader, runId),
  };
}

/**
 * Sums the cost of every attempt of the run (events with a `cost_usd`; an event without one adds nothing) and
 * the wall-clock (see `wallClock`), and compares them with `runs.cap_usd_effective` and `minutes` plus the
 * minutes granted on resume. Reaching a cap counts. A run without `cap_usd_effective` has no dollar cap.
 */
export function checkCaps({ deps, reader, runId, minutes }: CheckCapsOptions): CapVerdict {
  const run = reader.query('SELECT ticket, cap_usd_effective FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) throw runNotFound(runId);
  const ticket = String(run.ticket);
  const spentUsd = spentUsdOf(reader, runId);
  const clock = wallClock({ deps, reader, runId });
  const { elapsedMs } = clock;
  const capMinutes = minutes + clock.addedMinutes;
  const parsedCap = jsonNumber.safeParse(run.cap_usd_effective);
  const capUsd = parsedCap.success ? parsedCap.data : undefined;
  if (capUsd !== undefined && spentUsd >= capUsd) {
    return { kind: 'budget', spentUsd, capUsd, elapsedMs, next: budgetNext(ticket, spentUsd, capUsd) };
  }
  if (elapsedMs >= capMinutes * MINUTE_MS) {
    return { kind: 'timeout', spentUsd, capMinutes, elapsedMs, next: timeoutNext(ticket, elapsedMs, capMinutes) };
  }
  return { kind: 'within', spentUsd, elapsedMs };
}
