import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import { DASH } from '../../format';
import type { DetailRun } from '../../hooks/use-run-detail';
import { flowView, loopsUsed, STATE_MARKS, stateOfAll, stepTitle, type FlowView } from '../../lib/flow';
import { badge, badgeButton, chip, popover, popoverFoot, popoverHead, popoverLink, popoverTitle, strip } from './flow-badge.css';
import { identity } from './run-detail.css';

/** `awaiting_approval` takes too much of the strip, so an approval reads as one word. */
function chipLabel(phase: string, done: boolean): string {
  return phase === 'awaiting_approval' || phase === 'awaiting_mockup_approval' ? (done ? 'approved' : 'approval') : phase;
}

function Popover({ run, view, onLeave }: { run: DetailRun; view: FlowView; onLeave: () => void }) {
  const { phases, at, current } = view;
  const testId = `run-detail.flow-popover.${run.run_id}`;
  const model = current === null || current.step === null ? null : run.steps.filter((row) => row.step === current.step).at(-1)?.model ?? null;
  const where = current === null ? 'the run is finished' : `${view.stop === null ? 'current step' : 'stopped in'}: ${stepTitle(current)}${model === null ? '' : ` (${model})`}`;
  return (
    <div className={popover} role="dialog" aria-label="Phases of the flow" data-testid={testId}>
      <div className={popoverHead}>
        <p className={popoverTitle}>{`Flow ${view.flow} \u00b7 ${view.title} (${run.tier ?? DASH})`}</p>
        <p data-testid={`${testId}.summary`}>{[`phase ${at + 1} / ${phases.length}`, ...loopsUsed(view)].join(' \u00b7 ')}</p>
      </div>
      <ol className={strip}>
        {phases.map((phase, index) => {
          const state = index < at || current === null ? 'done' : index > at ? 'pending' : stateOfAll([current]);
          return (
            <li key={phase} className={chip} data-state={state} data-testid={`${testId}.${phase}`} aria-current={index === at && current !== null ? 'step' : undefined}>
              {`${STATE_MARKS[state]} ${chipLabel(phase, state === 'done')}`}
            </li>
          );
        })}
      </ol>
      <div className={popoverFoot}>
        <p data-testid={`${testId}.current`}>{`Read-only helper \u00b7 ${where}`}</p>
        <Link className={popoverLink} to={`/runs/${run.run_id}/flow`} onClick={onLeave} data-testid={`${testId}.open`}>View full flow →</Link>
      </div>
    </div>
  );
}

/** The flow and tier of the run. A click shows its phases. */
export function FlowBadge({ run }: { run: DetailRun }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const view = flowView(run);
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    }
    function onPress(event: PointerEvent): void {
      if (event.target instanceof Node && root.current?.contains(event.target) !== true) setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPress);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress);
    };
  }, [open]);
  const words = (
    <>
      <span>flow</span>
      <span data-testid="run-detail.header.flow">{run.flow ?? DASH}</span>
      <span aria-hidden="true">{'\u00b7'}</span>
      <span data-testid="run-detail.header.tier">{run.tier ?? DASH}</span>
    </>
  );
  if (view === null) return <span className={identity}>{words}</span>;
  return (
    <span className={badge} ref={root}>
      <button type="button" className={badgeButton} aria-expanded={open} data-testid="run-detail.header.flow-badge" ref={button} onClick={() => setOpen(!open)}>
        {words}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? <Popover run={run} view={view} onLeave={() => setOpen(false)} /> : null}
    </span>
  );
}
