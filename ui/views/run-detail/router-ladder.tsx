import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun } from '../../hooks/use-run-detail';
import { STATE_MARKS, type FlowEdge } from '../../lib/flow';
import { routerChecks, type RouteDecision, type RouterCheck } from '../../lib/router-checks';
import { FlowArrows } from './flow-arrows';
import { card, cardBody, cardLink, cardTitle, checks, ladder, legend, mapBox, mark, panel, scroll } from './flow.css';

const TONES = { done: 'done', stopped: 'attention', pending: 'idle' } as const;
const BADGES = { done: 'ok', stopped: 'attention', pending: 'neutral' } as const;

function Check({ check, step }: { check: RouterCheck; step: number }) {
  const { title, state, badge, text } = check;
  return (
    <Panel as="li" radius="table" className={card[TONES[state]]}>
      <div className={cardLink} data-step={step} data-stage={step > 5 ? 1 : 0} data-row={step} data-state={state} data-testid={`run-detail.router-step.${step}`}>
        <span className={cardTitle}>
          <span className={state === 'stopped' ? mark.attention : undefined}><span className={mark[TONES[state]]} aria-hidden="true">{STATE_MARKS[state]}</span> {`${step}. ${title}`}</span>
          <StatusBadge tone={BADGES[state]} size="mini" dot={false}>{badge}</StatusBadge>
        </span>
        <span className={cardBody}>{text}</span>
      </div>
    </Panel>
  );
}

/** The steps the router took in order, and the one that refused the ticket. Read only. */
export function RouterLadder({ run, route }: { run: DetailRun; route: RouteDecision }) {
  const steps = routerChecks(route).map((check, index) => ({ check, step: index + 1 }));
  const edges = steps.slice(1).map(({ check, step }): FlowEdge => ({ from: String(step - 1), to: String(step), kind: 'next', label: null, state: check.state }));
  return (
    <Panel as="section" className={panel}>
      <div data-testid={`run-detail.router-ladder.${run.run_id}`}>
        <SectionHeader title={'Router decision path \u00b7 steps 1\u201310'}>
          <p className={legend} aria-hidden="true">
            <span className={mark.done}>✓ passed</span>
            <span className={mark.attention}>✕ decided here</span>
            <span className={mark.idle}>○ not reached</span>
          </p>
        </SectionHeader>
        <div className={scroll}>
          <div className={mapBox}>
            <div className={ladder}>
              {[steps.slice(0, 5), steps.slice(5)].map((column) => (
                <ol key={column[0]?.step} className={checks} start={column[0]?.step}>
                  {column.map(({ check, step }) => <Check key={step} check={check} step={step} />)}
                </ol>
              ))}
            </div>
            <FlowArrows edges={edges} stop="stop" testId="run-detail.router-arrow" />
          </div>
        </div>
      </div>
    </Panel>
  );
}
