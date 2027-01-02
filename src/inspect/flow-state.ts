import type { SQLOutputValue } from 'node:sqlite';

import { EXIT_CODES } from '../cli/exit-codes.js';
import { FLOWS, type FlowDefinition, type FlowStep } from '../event-log/flow-definition.js';
import { runHistoryOfRows } from '../event-log/history.js';
import { readTolerantPayload, type EventPayload } from '../event-log/payloads.js';
import { isPhase, STOP_STATUSES } from '../event-log/schema.js';
import { parseStepName } from '../event-log/step-id.js';
import { draftPrsOf } from '../run-state/parts.js';
import { textCell } from './sql-cells.js';

type Row = Record<string, SQLOutputValue>;

/** `failed` is a check that sent the run back. `stopped` is the step the run stopped in. `waiting` waits for a person. */
type StepState = 'done' | 'failed' | 'running' | 'waiting' | 'stopped' | 'skipped' | 'pending';

interface FlowStepJson {
  id: string;
  state: StepState;
  /** The latest worker step behind it, such as `fix-2`. Null for code, a person, or a step that did not start. */
  step: string | null;
  attempt: number | null;
  /** Loops or attempts used, and their cap. Null for a step that has none. */
  used: number | null;
  cap: number | null;
}

export interface FlowStateJson {
  /** The phase the run is in, or the last one it was in. */
  phase: string;
  /** The id of the step the run is in or stopped in. Null for a finished run. */
  current: string | null;
  steps: FlowStepJson[];
  stop: { status: string; reason: string | null; next: string | null; exit_code: number | null } | null;
  /** The router decision. Null when the run has none that can be read. */
  route: EventPayload<'route'> | null;
}

interface FlowStateInput {
  flow: string | null;
  status: string | null;
  /** Every event of the run, in id order. */
  events: readonly Row[];
  steps: readonly { step: string; attempt: number; status: string; exit_reason: string | null }[];
  /** The plan that is on disk now has an approval. */
  approved: boolean;
  /** `caps.<flow>.fix_loops`. */
  fixLoops: number | null;
}

/** What the log says about a step. `none` when it says nothing yet. */
type Evidence = 'ok' | 'bad' | 'skipped' | 'none';

export function exitCodeOf(status: string): number | null {
  if (status === 'refused' || status === 'config_drift') return EXIT_CODES.refused;
  if (status === 'breach') return EXIT_CODES.breach;
  // Another command ended the run, so the run itself has no exit code.
  if (status === 'killed' || status === 'interrupted' || status === 'abandoned') return null;
  return EXIT_CODES.needsAttention;
}

/** Why a stopped run stopped: the router's words, the last try of a reproduction, or the exit reason of the last step. */
export function reasonOf(status: string, events: readonly Row[], steps: readonly { status: string; exit_reason: string | null }[]): string | null {
  const latest = (type: string) => events.filter((event) => event.type === type).at(-1);
  const route = readTolerantPayload(latest('route'), 'route');
  if (route !== undefined && route.decision !== 'accept') return route.reason;
  if (status === 'cannot_reproduce') return readTolerantPayload(latest('repro'), 'repro')?.result ?? null;
  const last = steps.at(-1);
  return last?.status === 'failed' ? last.exit_reason : null;
}

/** Where a run is in its flow, from its log. Null for a flow with no definition. */
export function flowStateOf({ flow, status, events, steps: rows, approved, fixLoops }: FlowStateInput): FlowStateJson | null {
  if (flow === null || !Object.hasOwn(FLOWS, flow)) return null;
  // SAFETY: the line above proves `flow` is a key of FLOWS.
  const { stages }: FlowDefinition = FLOWS[flow as keyof typeof FLOWS];
  const steps = stages.flatMap((stage) => stage.steps);
  const ofType = (type: string) => events.filter((event) => event.type === type);

  const kindOf = (name: string | null) => (name === null ? undefined : parseStepName(name)?.kind);
  const rowOf = (step: FlowStep) => (step.kind === undefined ? undefined : rows.filter((row) => kindOf(row.step) === step.kind).at(-1));

  const moves = ofType('run_status').map((row) => ({ id: Number(row.id), ...readTolerantPayload(row, 'run_status') }));
  const entered = moves.filter((move) => move.to !== undefined && isPhase(move.to)).at(-1);
  const phase = entered?.to ?? 'preflight';
  const at = steps.findIndex((step) => step.during.some((name) => name === phase));
  const inPhase = steps.filter((step) => step.during.some((name) => name === phase));
  const finished = status === 'passed' || status === 'approved';
  const stopped = STOP_STATUSES.some((stop) => stop === status);

  const { drafts, complete } = draftPrsOf(events, readTolerantPayload);
  const merged = complete && drafts.every((draft) => draft.merged_at !== undefined);

  function evidenceOf(step: FlowStep): Evidence {
    const row = rowOf(step);
    if (row !== undefined) return row.status === 'done' ? 'ok' : row.status === 'failed' ? 'bad' : 'none';
    if (step.id === 'approval' && approved) return 'ok';
    if (step.id === 'changes') return moves.some((move) => move.to === 'changes_requested') ? 'ok' : 'none';
    if (step.event === undefined) return 'none';
    const found = ofType(step.event);
    if (found.length === 0) return 'none';
    if (readTolerantPayload(found.at(-1), 'explorer')?.skipped !== undefined) return 'skipped';
    // A round writes one event per gate or verifier, so the latest one of each counts.
    const latest = new Map(found.map((event) => [
      readTolerantPayload(event, 'gate')?.command ?? readTolerantPayload(event, 'verifier')?.verifier ?? '',
      event.status,
    ]));
    return [...latest.values()].includes('failed') ? 'bad' : 'ok';
  }

  /** The step an event is about, when the run can work on it in this phase. */
  function stepOfEvent(event: Row): FlowStep | undefined {
    if (event.type === 'loop') return inPhase.find((step) => step.loop !== undefined && step.loop === readTolerantPayload(event, 'loop')?.kind);
    const kind = event.type === 'usage' ? kindOf(textCell(event.step)) : undefined;
    return inPhase.find((step) => step.event === event.type || (kind !== undefined && step.kind === kind));
  }

  function currentStep(): FlowStep | undefined {
    if (finished) return undefined;
    const last = rows.at(-1);
    if (last !== undefined && (last.status === 'running' || (stopped && last.status === 'failed'))) {
      const working = inPhase.find((step) => step.kind === kindOf(last.step));
      if (working !== undefined) return working;
    }
    const main = inPhase.filter((step) => step.detour === undefined);
    const latest = events.filter((event) => Number(event.id) > (entered?.id ?? 0)).map(stepOfEvent).filter((step) => step !== undefined).at(-1);
    if (latest === undefined) {
      const needed = main.filter((step) => step.optional === undefined);
      return needed.find((step) => evidenceOf(step) === 'none') ?? needed.at(-1) ?? inPhase[0];
    }
    if (evidenceOf(latest) !== 'ok') return latest;
    if (latest.detour !== undefined) return steps.find((step) => step.id === latest.backTo);
    return main[main.indexOf(latest) + 1] ?? latest;
  }

  const current = currentStep();
  const currentAt = current === undefined ? -1 : steps.indexOf(current);

  function stateOf(step: FlowStep, index: number): StepState {
    if (step.by === 'end') return finished ? 'done' : 'pending';
    // The merge is outside the run. `factory clean` saves it.
    if (step.during.length === 0) return merged ? 'done' : 'pending';
    // The person asked for changes, so the approval is open again.
    if (phase === 'changes_requested' && step.id === 'approval') return 'pending';
    if (step === current) {
      if (stopped) return 'stopped';
      return phase === 'awaiting_approval' || phase === 'awaiting_mockup_approval' ? 'waiting' : 'running';
    }
    const evidence = evidenceOf(step);
    const here = inPhase.includes(step);
    if (!finished && !here && index > at) return step.detour !== undefined && evidence === 'ok' ? 'done' : 'pending';
    if (evidence === 'skipped') return 'skipped';
    if (step.detour !== undefined) return evidence !== 'none' ? 'done' : finished || !here ? 'skipped' : 'pending';
    if (here && !finished && index > currentAt) return 'pending';
    if (evidence === 'bad') return 'failed';
    if (evidence === 'ok') return 'done';
    if (step.optional !== undefined) return 'skipped';
    return here && !finished && step.event !== undefined ? 'pending' : 'done';
  }

  function countsOf(step: FlowStep): Pick<FlowStepJson, 'used' | 'cap'> {
    if (step.loop !== undefined) {
      return { used: ofType('loop').filter((event) => readTolerantPayload(event, 'loop')?.kind === step.loop).length, cap: fixLoops };
    }
    // The first attempt is not a loop.
    if (step.event === 'repro') return { used: ofType('repro').length, cap: fixLoops === null ? null : fixLoops + 1 };
    return { used: null, cap: null };
  }

  const route = readTolerantPayload(ofType('route').at(-1), 'route') ?? null;

  return {
    phase,
    current: current?.id ?? null,
    steps: steps.map((step, index) => {
      const row = rowOf(step);
      return { id: step.id, state: stateOf(step, index), step: row?.step ?? null, attempt: row?.attempt ?? null, ...countsOf(step) };
    }),
    stop: status === null || !stopped ? null : {
      status,
      reason: reasonOf(status, events, rows),
      next: readTolerantPayload(runHistoryOfRows(events).latestStop(status), 'run_stop')?.next ?? null,
      exit_code: exitCodeOf(status),
    },
    route,
  };
}

/**
 * The map of a part that a later part followed. Its own steps come from `own`, the state of its events alone. The
 * steps that run once come from the run, but where the run is now belongs to the latest part, so that step is pending here.
 */
export function earlierPartState(run: FlowStateJson, own: FlowStateJson): FlowStateJson {
  // Only a flow A plan has several parts.
  const { stages }: FlowDefinition = FLOWS.A;
  const perPart = new Set(stages.flatMap((stage) => stage.steps).filter((step) => step.perPart).map((step) => step.id));
  const ownStep = new Map(own.steps.map((step) => [step.id, step] as const));
  return {
    ...run,
    current: null,
    stop: null,
    steps: run.steps.map((step) => {
      if (perPart.has(step.id)) return ownStep.get(step.id) ?? step;
      return step.id === run.current ? { ...step, state: 'pending' } : step;
    }),
  };
}
