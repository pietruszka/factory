import { exitReasonWords, variant } from '../../format';
import type { DetailRun } from '../../hooks/use-run-detail';
import type { FlowView } from '../../lib/flow';
import { stopBox, stopNext, stopReason, stopTitle } from './flow.css';

/** Where the run stopped, why, and the next command. Read only: a person runs it in a terminal. */
export function FlowStop({ run, view, title, detail }: { run: DetailRun; view: FlowView; title?: string; detail?: string }) {
  const { stop } = view;
  if (stop === null) return null;
  const testId = `run-detail.flow-stop.${run.run_id}`;
  const reason = detail ?? (stop.reason === null ? null : exitReasonWords(stop.reason, false));
  const exit = stop.exit_code === null ? '' : ` (exit ${stop.exit_code})`;
  return (
    <aside className={stopBox} data-tone={variant(run.status) === 'amber' ? 'amber' : 'attention'} data-testid={testId}>
      <div>
        <p className={stopTitle} data-testid={`${testId}.title`}>{`${title ?? `Stopped in ${view.phases[view.at] ?? ''} \u00b7 ${stop.status}`}${exit}`}</p>
        {reason === null ? null : <p className={stopReason} data-testid={`${testId}.reason`}>{reason}</p>}
      </div>
      {stop.next === null ? null : <p className={stopNext} data-testid={`${testId}.next`}>{`Next: ${stop.next}`}</p>}
    </aside>
  );
}
