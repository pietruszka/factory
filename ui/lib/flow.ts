import { FLOWS, type FlowDefinition, type FlowStep } from '../../src/event-log/flow-definition';
import type { DetailRun } from '../hooks/use-run-detail';

type FlowState = NonNullable<DetailRun['flow_state']>;
type StepState = FlowState['steps'][number]['state'];

/** A step of the flow with where this run is in it. */
export type ShownStep = Omit<FlowStep, 'by'> & { by: string } & Omit<FlowState['steps'][number], 'id'>;

/** The plan part the map shows: the latest one that started. Undefined for a plan with one part. */
export function shownPart(run: Pick<DetailRun, 'parts'>): DetailRun['parts'][number] | undefined {
  return run.parts.filter((part) => part.state !== 'pending').at(-1);
}

export interface FlowView {
  flow: string;
  title: string;
  stages: { title: string; phases: readonly string[]; steps: ShownStep[] }[];
  phases: string[];
  /** Index in `phases` of the phase the run is in, or the last one it was in. */
  at: number;
  current: ShownStep | null;
  stop: FlowState['stop'];
  route: FlowState['route'];
}

/** The flow of a run joined with its state. Null when the server sent none. */
export function flowView(run: Pick<DetailRun, 'flow' | 'flow_state'>): FlowView | null {
  const { flow, flow_state: state } = run;
  if (flow === null || state === null || !Object.hasOwn(FLOWS, flow)) return null;
  // SAFETY: the line above proves `flow` is a key of FLOWS.
  const definition: FlowDefinition = FLOWS[flow as keyof typeof FLOWS];
  const byId = new Map(state.steps.map((step) => [step.id, step] as const));
  const stages: FlowView['stages'] = definition.stages.map((stage) => ({
    ...stage,
    steps: stage.steps.flatMap((step) => {
      const found = byId.get(step.id);
      return found === undefined ? [] : [{ ...step, ...found }];
    }),
  }));
  const { stop } = state;
  const last = stages.find((stage) => stage.steps.at(-1)?.id === state.current);
  // The only stop that is a drawn end of a flow: the last try did not reproduce the bug.
  if (stop?.status === 'cannot_reproduce' && last !== undefined) {
    last.steps.push({
      id: 'cannot-reproduce', title: stop.status, by: `exit ${stop.exit_code ?? 1}`, about: 'No try is left. The run stopped for a person.',
      during: [], detour: true, state: 'stopped', step: null, attempt: null, used: null, cap: null,
    });
  }
  const phases = definition.stages.flatMap((stage) => stage.phases);
  // `changes_requested` is not on the way. The run goes back to the approval from it.
  const phase = state.phase === 'changes_requested' ? 'awaiting_mockup_approval' : state.phase;
  return {
    flow,
    title: definition.title,
    stages,
    phases,
    at: phases.findIndex((name) => name === phase),
    current: stages.flatMap((stage) => stage.steps).find((step) => step.id === state.current) ?? null,
    stop,
    route: state.route,
  };
}

export const STATE_MARKS: Record<StepState, string> = {
  done: '✓',
  failed: '✕',
  running: '●',
  waiting: '●',
  stopped: '✕',
  skipped: '○',
  pending: '○',
};

/** The state of a stage or a phase from the steps in it. Work after the run does not count. */
export function stateOfAll(steps: readonly ShownStep[]): StepState {
  const states = steps.flatMap((step) => (step.during.length > 0 ? [step.state] : []));
  const now = states.find((state) => state === 'stopped' || state === 'running' || state === 'waiting');
  if (now !== undefined) return now;
  return states.includes('pending') ? 'pending' : 'done';
}

/** `fix-1` when it ran, `fix-1..2` when it did not, else the title of the step. */
export function stepTitle(step: ShownStep): string {
  if (step.step !== null && step.id !== 'changes') return step.step;
  return step.loop !== undefined && step.cap !== null ? `${step.title}-1..${step.cap}` : step.title;
}

/** `fix 1/2 used in gating`, one part per kind of loop the run entered. */
export function loopsUsed({ stages }: FlowView): string[] {
  return stages.flatMap((stage) => stage.steps)
    .filter((step) => step.loop !== undefined && step.used !== null && step.used > 0)
    .map((step) => `${step.title} ${step.used}/${step.cap ?? '–'} used in ${step.during.join(', ')}`);
}

export interface FlowEdge {
  from: string;
  to: string;
  /** `detour` goes to a fix step. `back` returns to an earlier step. */
  kind: 'next' | 'detour' | 'back';
  label: string | null;
  state: StepState;
}

/** The arrows of a flow: each step to the next one, and each fix step out and back. */
export function edgesOf({ stages }: FlowView): FlowEdge[] {
  const steps = stages.flatMap((stage) => stage.steps);
  const main = steps.filter((step) => step.detour === undefined);
  const count = (step: ShownStep) => `${step.used ?? 0}/${step.cap ?? '–'}`;
  const next = main.slice(1).map((step, index): FlowEdge => {
    const from = main[index]?.id ?? '';
    // The build starts only on the plan that was approved.
    return { from, to: step.id, kind: 'next', state: step.state, label: from === 'approval' && steps.some(({ id }) => id === 'plan') ? 'sha256' : null };
  });
  const loops = steps.flatMap((step, index): FlowEdge[] => {
    if (step.detour === undefined) {
      if (step.backTo === undefined) return [];
      return [{ from: step.id, to: step.backTo, kind: 'back', state: (step.used ?? 0) > 1 ? 'done' : 'pending', label: `retry ${count(step)}` }];
    }
    const before = steps.slice(0, index).filter((other) => other.detour === undefined).at(-1);
    const out = { from: before?.id ?? '', to: step.id, kind: 'detour', state: step.state } as const;
    if (step.backTo === undefined) return [{ ...out, label: '> limit' }];
    return [{ ...out, label: step.loop === undefined ? null : `fix ${count(step)}` }, { from: step.id, to: step.backTo, kind: 'back', state: step.state, label: null }];
  });
  return [...next, ...loops];
}
