import { Fragment } from 'react';
import { useSearchParams } from 'react-router';

import { Panel } from '../../components/panel';
import { splitCost } from '../../format';
import type { DetailRun } from '../../hooks/use-run-detail';
import { shownPart, STATE_MARKS } from '../../lib/flow';
import { mark, partArrow, partFoot, partPick, partRow, partTile, partTitle } from './flow.css';
import { PrLink } from './pr-link';

/** One tile per plan part. A click shows the steps of that part in the map. */
export function FlowParts({ run, shown, stopped }: { run: DetailRun; shown: number; stopped: 'amber' | 'attention' }) {
  const [, setParams] = useSearchParams();
  const latest = shownPart(run)?.part;
  const tones = { done: 'done', running: 'running', failed: stopped, stopped, pending: 'idle' } as const;
  return (
    <div className={partRow}>
      {run.parts.map(({ part, title, state, duration, usage, pr }) => {
        const id = `run-detail.flow-part.${part}`;
        const facts = [...(state === 'done' ? [] : [state]), ...(duration === null ? [] : [duration]), splitCost(usage.cost).figure];
        return (
          <Fragment key={part}>
            {part === 1 ? null : <span className={partArrow} aria-hidden="true">→</span>}
            <Panel radius="table" className={partTile}>
              <button type="button" className={partPick} aria-pressed={part === shown} disabled={state === 'pending'} data-testid={id} onClick={() => { setParams(part === latest ? {} : { part: String(part) }); }}>
                <span className={mark[tones[state]]} aria-hidden="true">{STATE_MARKS[state]}</span>
                <span className={partTitle}>{` ${part} \u00b7 ${title}`}</span>
              </button>
              <span className={partFoot}>
                <span data-testid={`${id}.facts`}>{state === 'pending' ? 'not started' : facts.join(' \u00b7 ')}</span>
                {pr === null ? null : <PrLink pr={pr} testId={`${id}.pr`}>{`PR #${pr.number}`}</PrLink>}
              </span>
            </Panel>
          </Fragment>
        );
      })}
    </div>
  );
}
