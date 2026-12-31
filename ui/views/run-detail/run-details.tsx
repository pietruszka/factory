import type { ReactNode } from 'react';

import { CopyButton } from '../../components/copy-button';
import { Sheet } from '../../components/sheet';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun } from '../../hooks/use-run-detail';
import { appRunCommand, DASH, hashEnds, runTicket } from '../../format';
import {
  detailsBlock, detailsCode, detailsHead, detailsLabel, detailsLine, detailsMuted, detailsRow, detailsValue, detailsWrap, prLink,
} from './run-detail.css';

function Block({ label, tool, children }: { label: string; tool?: ReactNode; children: ReactNode }) {
  return (
    <section className={detailsBlock}>
      <div className={detailsHead}>
        <h3 className={detailsLabel}>{label}</h3>
        {tool}
      </div>
      {children}
    </section>
  );
}

function Worktree({ run }: { run: DetailRun }) {
  const { worktree, app_run: app } = run;
  if (worktree === null) return <Block label="Worktree"><p className={detailsLine}>This run has no worktree yet.</p></Block>;
  if (worktree.removed || !worktree.exists) {
    return (
      <Block label="Worktree" tool={<StatusBadge tone="amber" size="detail" dot testId="run-detail.worktree.removed">removed</StatusBadge>}>
        <code className={`${detailsCode} ${detailsMuted}`} data-testid="run-detail.worktree.path">{worktree.path}</code>
      </Block>
    );
  }
  const command = app === null ? null : appRunCommand(worktree.path, app);
  return (
    <>
      <Block label="Worktree" tool={<CopyButton text={worktree.path} label="Copy" testId="run-detail.worktree.copy" />}>
        <code className={detailsCode} data-testid="run-detail.worktree.path">{worktree.path}</code>
      </Block>
      {app === null || command === null ? null : (
        <Block label="Run the app" tool={<CopyButton text={command} label="Copy" testId="run-detail.worktree.command-copy" />}>
          <code className={detailsCode} data-testid="run-detail.worktree.command">{command}</code>
          {app.url === null ? null : (
            <p className={detailsLine}>
              {'After you start it, open '}
              <a className={prLink} data-testid="run-detail.worktree.url" href={app.url}>{`${app.url} \u2197`}</a>
            </p>
          )}
        </Block>
      )}
    </>
  );
}

function Identifiers({ run }: { run: DetailRun }) {
  const rows = [
    { id: 'run', label: 'Run', value: run.run_id },
    { id: 'repo', label: 'Repo', value: run.repo },
    { id: 'base', label: run.flow === 'F' ? 'Head' : 'Base', value: run.base_commit },
    { id: 'config', label: 'Config', value: run.config_hash },
    { id: 'plan', label: 'Plan', value: run.approvals.at(-1)?.plan_hash ?? null },
  ];
  return (
    <Block label="Identifiers">
      {rows.map(({ id, label, value }) => (
        <div key={id} className={detailsRow}>
          <span>{label}</span>
          <span className={detailsValue} data-testid={`run-detail.details.${id}`}>{value === null ? DASH : id === 'repo' ? value : hashEnds(value)}</span>
          {value === null ? null : <CopyButton text={value} label="Copy" testId={`run-detail.details.${id}-copy`} />}
        </div>
      ))}
    </Block>
  );
}

function LiveProcesses({ run }: { run: DetailRun }) {
  const open = run.stale ? [] : run.processes.filter((row) => row.ended_at === null && row.pid !== null);
  return (
    <Block label="Process">
      {open.length === 0 ? <p className={detailsLine} data-testid="run-detail.details.no-process">No process is running for this run.</p> : null}
      {open.map((row) => {
        const testId = `run-detail.process.${row.pid}`;
        return (
          <p key={row.pid} className={`${detailsLine} ${detailsWrap}`} data-testid={testId}>
            <span data-testid={`${testId}.pid`}>{row.pid}</span>
            <span data-testid={`${testId}.step`}>{row.step ?? ''}</span>
            <span data-testid={`${testId}.start`}>{row.started_at ?? ''}</span>
            <span data-testid={`${testId}.command`}>{row.command ?? ''}</span>
          </p>
        );
      })}
    </Block>
  );
}

/** The paths, hashes and the process of a run, one click away from every tab. */
export function RunDetails({ run }: { run: DetailRun }) {
  return (
    <Sheet title="Run details" sub={`${runTicket(run)} \u00b7 ${run.status ?? DASH}`} testId="run-detail.header.details">
      <Worktree run={run} />
      <Identifiers run={run} />
      <LiveProcesses run={run} />
    </Sheet>
  );
}
