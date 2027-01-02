import { Link } from 'react-router';

import { formatUsdCents } from '../../../src/cost/format';
import { parseStepName } from '../../../src/event-log/step-id';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { hashEnds, span, splitCost, variant } from '../../format';
import type { DetailRun } from '../../hooks/use-run-detail';
import { mergedCount, runPrs } from '../../lib/prs';
import { edgesOf, STATE_MARKS, stateOfAll, stepTitle, type FlowView, type ShownStep } from '../../lib/flow';
import { FlowArrows } from './flow-arrows';
import {
  card, cardBody, cardFoot, cardLink, cardTitle, cards, foot, legend, legendLoop, map, mapBox, mark, note, panel, phaseLine, repeat, repeatLine, scroll, stage, stageHead, stageNumber, stageTitle, stageTone,
} from './flow.css';
import { FlowParts } from './flow-parts';

type Tone = keyof typeof card;

function toneOf(state: ShownStep['state'], run: DetailRun): Tone {
  if (state === 'done' || state === 'running' || state === 'waiting') return state;
  if (state === 'failed') return 'amber';
  if (state === 'stopped') return variant(run.status) === 'amber' ? 'amber' : 'attention';
  return 'idle';
}

const BADGE_TONES: Record<Tone, string> = { done: 'ok', running: 'live', waiting: 'human', amber: 'amber', attention: 'attention', idle: 'neutral' };

/** Every stored attempt of the worker step behind a card, in the plan part the map shows. */
function rowsOf(step: ShownStep, run: DetailRun, part: number | undefined): DetailRun['steps'] {
  return step.kind === undefined ? [] : run.steps.filter((row) => {
    const id = parseStepName(row.step);
    return id !== undefined && id.kind === step.kind && (id.part ?? part) === part;
  });
}

type Part = DetailRun['parts'][number];

/** What this run did in the step, or what the step is for. */
function bodyOf(step: ShownStep, view: FlowView, run: DetailRun, part: number | undefined): string {
  if (part !== undefined && step.aboutParts !== undefined) return step.aboutParts;
  if (step.id === 'route' && view.route !== null) return `${step.about} Routed flow ${view.flow} \u00b7 ${run.tier ?? ''} (${view.route.rule}).`;
  const hash = run.approvals.at(-1)?.plan_hash ?? null;
  if (step.id === 'approval' && step.state === 'done' && hash !== null) return `Approved the plan with sha256 ${hashEnds(hash)}.`;
  if (step.id === 'red-run' && view.stop?.status === 'cannot_reproduce' && view.stop.reason !== null) return `${step.about} Last attempt: ${view.stop.reason}.`;
  const model = rowsOf(step, run, part).at(-1)?.model ?? null;
  return step.id === 'review' && model !== null ? `${step.about} Model: ${model}.` : step.about;
}

function footOf(step: ShownStep, view: FlowView, run: DetailRun, part: number | undefined): string {
  const used = step.used === null ? '' : `${step.used} / ${step.cap ?? '\u2013'} used`;
  switch (step.state) {
    case 'pending':
      if (step.during.length === 0) return mergedCount(run) > 0 ? `${mergedCount(run)} of ${runPrs(run).length} merged` : 'human handoff';
      return [view.stop === null ? 'pending' : 'not reached', ...(step.loop === undefined ? [] : [used])].join(' \u00b7 ');
    case 'skipped':
      return step.detour === undefined ? 'skipped' : 'not needed';
    case 'running':
      return 'running';
    case 'waiting':
      return 'waiting for a person';
    case 'failed':
      return step.event === 'review' ? 'changes requested' : 'failed';
    case 'stopped':
      return [run.status ?? 'stopped', ...(used === '' ? [] : [used])].join(' \u00b7 ');
    case 'done': {
      if (step.id === 'approval') return run.approval_wait === null ? 'approved' : `approved \u00b7 ${run.approval_wait} wait`;
      if (part !== undefined && step.event === 'draft_pr') return `done \u00b7 ${run.parts.filter(({ pr }) => pr !== null).length} draft PRs`;
      if (step.event === 'pr_merged') return 'merged';
      const rows = rowsOf(step, run, part);
      const only = rows[0];
      if (only === undefined) {
        const loops = view.stages.flatMap((stageOf) => stageOf.steps).find((other) => other.backTo === step.id && other.loop !== undefined)?.used ?? 0;
        return step.event === 'gate' || step.event === 'verifier' ? `passed${loops === 0 ? '' : ` \u00b7 round ${loops + 1}`}` : 'done';
      }
      if (rows.length === 1) return `done \u00b7 ${span(only.started_at, only.ended_at)} \u00b7 ${splitCost(only.usage.cost).figure}`;
      const usd = rows.reduce((sum, row) => sum + row.usage.reported_usd + row.usage.estimated_usd, 0);
      return `done \u00b7 ${rows.length} runs \u00b7 ${formatUsdCents(usd)}`;
    }
  }
}

function Card({ step, view, run, part, at }: { step: ShownStep; view: FlowView; run: DetailRun; part: number | undefined; at: { stage: number; row: number } }) {
  const tone = toneOf(step.state, run);
  const content = (
    <>
      <span className={cardTitle}>
        <span className={step.state === 'stopped' ? mark[tone] : undefined}><span className={mark[tone]} aria-hidden="true">{STATE_MARKS[step.state]}</span> {stepTitle(step)}</span>
        <StatusBadge tone={BADGE_TONES[tone]} size="mini" dot={false}>{step.during.length > 0 && (step.state === 'running' || step.state === 'stopped') ? step.state : step.by}</StatusBadge>
      </span>
      <span className={cardBody}>{bodyOf(step, view, run, part)}</span>
      <span className={`${cardFoot} ${mark[tone]}`} data-testid={`run-detail.flow-step.${step.id}.foot`}>{footOf(step, view, run, part)}</span>
    </>
  );
  const props = {
    className: cardLink,
    'data-step': step.id,
    'data-stage': at.stage,
    'data-row': at.row,
    'data-state': step.state,
    'data-testid': `run-detail.flow-step.${step.id}`,
  };
  const finished = step.step !== null && step.attempt !== null && step.state !== 'running' && step.state !== 'pending';
  return (
    <Panel as="li" radius="table" className={card[tone]}>
      {finished
        ? <Link {...props} to={`/runs/${run.run_id}/steps/${step.step}/${step.attempt}`}>{content}</Link>
        : <div {...props}>{content}</div>}
    </Panel>
  );
}

function summaryOf({ phases, at, stop, current }: FlowView, earlier: Part | undefined): string {
  const total = `${phases.length} phases`;
  if (earlier !== undefined) return `${total} \u00b7 part ${earlier.part} finished`;
  if (stop !== null) return `${total} \u00b7 stopped at phase ${at + 1} (${phases[at] ?? ''})`;
  if (current === null) return `${total} \u00b7 finished`;
  return `${total} \u00b7 phase ${at + 1} of ${phases.length} ${current.state === 'waiting' ? 'waiting' : 'active'}`;
}

function footerOf(view: FlowView, run: DetailRun, part: Part | undefined, earlier: Part | undefined): string {
  const { stop, current, phases, at } = view;
  const steps = view.stages.flatMap((stageOf) => stageOf.steps);
  const loops = steps.filter((step) => step.loop !== undefined);
  const cap = loops[0]?.cap ?? null;
  const caps = cap === null ? [] : [`caps.${view.flow}.fix_loops = ${cap}${part === undefined ? '' : ' per part'} (${part === undefined ? '' : `part ${part.part}: `}${loops.map((step) => `${step.used ?? 0} used in ${step.during.join(', ')}`).join(', ')})`];
  const where = earlier !== undefined
    ? [`Part ${earlier.part} finished`, `status: ${run.status ?? ''}`]
    : stop !== null
      ? ['Stopped run', `status: ${stop.status}`]
      : current === null
        ? ['Finished run', `status: ${run.status ?? ''}`]
        : ['Live run', `current phase: ${phases[at] ?? ''} (step ${stepTitle(current)})`];
  return [...where, ...caps].join(' \u00b7 ');
}

/** The steps of the flow of a run and where the run is in them. `part` is the plan part it shows. Read only. */
export function FlowMap({ run, view, part }: { run: DetailRun; view: FlowView; part: Part | undefined }) {
  const kept = run.worktree?.exists === true && !run.worktree.removed;
  const now = view.current?.state === 'waiting' ? 'waiting' : 'running';
  const testId = `run-detail.flow-map.${run.run_id}`;
  // Only a part that a later one followed has a map of its own.
  const earlier = part?.flow_state == null ? undefined : part;
  const columns = { gridTemplateColumns: `repeat(${view.stages.length}, minmax(236px, 1fr))` };
  return (
    <Panel as="section" className={panel}>
      <div data-testid={testId}>
        <SectionHeader title={`Flow ${view.flow} \u00b7 ${view.title}`}>
          <p className={note} data-tone={view.stop === null ? undefined : toneOf('stopped', run)} data-testid={`${testId}.summary`}>{summaryOf(view, earlier)}</p>
          <p className={legend} aria-hidden="true">
            <span className={mark.done}>✓ done</span>
            {view.stop === null
              ? <><span className={mark[now]}>{`● ${now}`}</span><span className={mark.idle}>○ pending</span></>
              : <><span className={mark[toneOf('stopped', run)]}>✕ stopped</span><span className={mark.idle}>○ not reached</span></>}
            {view.stages.length > 1 ? <span className={legendLoop}>fix / revise loop (used/cap)</span> : null}
          </p>
        </SectionHeader>
        {part === undefined ? null : <FlowParts run={run} shown={part.part} stopped={toneOf('stopped', run) === 'amber' ? 'amber' : 'attention'} />}
        <div className={scroll}>
          <div className={mapBox}>
            {part === undefined ? null : (
              <div className={repeat} style={columns}>
                <span className={repeatLine} data-testid={`${testId}.shown`}>{`\u21bb these steps repeat for each part \u00b7 shown: part ${part.part}, ${part.title}`}</span>
              </div>
            )}
            <ol className={map} style={columns}>
              {view.stages.map((stageOf, index) => {
                const state = stateOfAll(stageOf.steps);
                const tone = toneOf(state, run);
                const suffix = state === 'running' ? ' \u00b7 active' : state === 'stopped' || state === 'waiting' ? ` \u00b7 ${state}` : '';
                return (
                  <Panel as="li" key={stageOf.title} radius="table" className={`${stage} ${stageTone[tone]}`}>
                    <div className={stageHead}>
                      <span className={`${stageNumber} ${mark[tone]}`}>{String(index + 1).padStart(2, '0')}</span>
                      <h3 className={stageTitle}>{stageOf.title}</h3>
                      <span className={mark[tone]} aria-hidden="true">{STATE_MARKS[state]}</span>
                      <p className={phaseLine} title={stageOf.phases.join(' \u00b7 ')}>{`${stageOf.phases.join(' \u00b7 ')}${suffix}`}</p>
                    </div>
                    <ol className={cards}>
                      {stageOf.steps.map((step, row) => <Card key={step.id} step={step} view={view} run={run} part={part?.part} at={{ stage: index, row }} />)}
                    </ol>
                  </Panel>
                );
              })}
            </ol>
            <FlowArrows edges={edgesOf(view)} stop={toneOf('stopped', run) === 'amber' ? 'loop' : 'stop'} testId="run-detail.flow-loop" />
          </div>
        </div>
        <div className={foot}>
          <span data-testid={`${testId}.footer`}>{footerOf(view, run, part, earlier)}</span>
          <span className={mark[view.stop === null ? 'running' : toneOf('stopped', run)]}>{`read-only \u00b7 ${view.stop !== null && kept ? 'worktree preserved' : 'click a finished step to inspect'}`}</span>
        </div>
      </div>
    </Panel>
  );
}
