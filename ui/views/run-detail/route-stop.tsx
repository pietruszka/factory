import { Panel } from '../../components/panel';
import type { DetailRun } from '../../hooks/use-run-detail';
import { runTicket } from '../../format';
import { mark, panel, stageTitle, stopNext, stopWords } from './flow.css';

/** What a refused run left behind, and the command for the changed ticket. Read only: a person runs it in a terminal. */
export function RouteStop({ run }: { run: DetailRun }) {
  return (
    <Panel as="section" className={panel}>
      <h2 className={stageTitle}>{'run_stop \u00b7 next action'}</h2>
      <p className={stopWords}>A refused run writes run_stop. It makes no run folder and no worktree, and it starts no model.</p>
      <p className={`${stopNext} ${mark.running}`} data-testid={`run-detail.route-stop.${run.run_id}.command`}>
        # After splitting or updating labels:
        <br />
        {`factory plan ${runTicket(run)}`}
      </p>
    </Panel>
  );
}
