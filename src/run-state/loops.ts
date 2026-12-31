import type { RunStateContext } from './context.js';
import { currentPart } from './parts.js';
import { transition } from './transition.js';

export type LoopKind = 'fix' | 'verify_fail' | 'revision' | 'review';

export interface LoopDecision {
  allowed: boolean;
  /** How many loops of this kind the run has entered, this one included. */
  count: number;
}

const EVENT_TYPE = 'loop';

/** How many loops of this kind the run has entered. Those of the current part only, when the plan has several. */
export function loopsEntered({ reader }: Pick<RunStateContext, 'reader'>, runId: string, kind: LoopKind): number {
  return Number(
    reader.query(
      "SELECT COUNT(*) AS n FROM events WHERE run_id = ? AND type = ? AND json_extract(payload_json, '$.kind') = ? AND json_extract(payload_json, '$.part') IS ?",
      runId,
      EVENT_TYPE,
      kind,
      currentPart(reader, runId)?.part ?? null,
    )[0]?.n ?? 0,
  );
}

/**
 * Counts a fix, verify-fail, revision or review loop. The first `limit` of a kind are allowed and recorded as
 * events. The next is refused: it is not recorded, and the run moves to `needs_human`.
 */
export function enterLoop(context: RunStateContext, runId: string, kind: LoopKind, limit: number): LoopDecision {
  const count = loopsEntered(context, runId, kind) + 1;
  if (count > limit) {
    transition(context, runId, 'needs_human');
    return { allowed: false, count };
  }
  const part = currentPart(context.reader, runId)?.part;
  context.log.appendEvent({ run_id: runId, type: EVENT_TYPE, payload: part === undefined ? { kind } : { kind, part } });
  return { allowed: true, count };
}
