import { Panel } from '../../components/panel';
import { microLabel } from '../../components/section-header.css';
import type { RefinementBody } from '../../hooks/use-refinement';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH } from '../../format';
import { chip, muted, pauseGrid } from './refinement.css';

function stateLine(status: DetailRun['status'], version: string | null): string {
  if (status === 'awaiting_mockup_approval') return `${status} \u00b7 0 tokens`;
  if (status === 'changes_requested' && version !== null) return `${status} \u00b7 revising ${version}`;
  if (status === 'approved' && version !== null) return `${status} \u00b7 ${version}`;
  return status ?? DASH;
}

/** Commands to copy into a terminal, only the ones factory accepts in this status. */
function commands(status: DetailRun['status'], ticket: string): string[] {
  if (status === 'awaiting_mockup_approval') return [`factory resume ${ticket} --approve`, `factory resume ${ticket} --changes --note "..."`];
  if (status === 'approved') return [`factory plan ${ticket}`];
  return [];
}

export function Pause({ run, body }: { run: DetailRun; body: RefinementBody }) {
  const hints = commands(run.status, run.ticket ?? '');
  return (
    <Panel pad="strip">
      <div className={pauseGrid}>
        <span className={microLabel}>{run.status === 'awaiting_mockup_approval' ? 'Pause' : 'State'}</span>
        <span>
          <span className={chip} data-testid="refinement.pause.state">{stateLine(run.status, body.mockup?.version_name ?? null)}</span>
          {body.approval === null ? null : (
            <span className={muted} data-testid="refinement.pause.approval">{` approved by ${body.approval.approver} with ${body.approval.client}`}</span>
          )}
        </span>
        {hints.length === 0 ? null : (
          <>
            <span className={microLabel}>{run.status === 'approved' ? 'Next' : 'Resume'}</span>
            <span>
              {hints.map((hint, index) => <code key={hint} className={chip} data-testid={`refinement.pause.command.${index + 1}`}>{hint}</code>)}
              <span className={muted} data-testid="refinement.pause.hint">{`Read-only hint · run ${hints.length === 1 ? 'this' : 'these'} in the terminal`}</span>
            </span>
          </>
        )}
      </div>
    </Panel>
  );
}
