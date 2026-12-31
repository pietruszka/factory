import { CopyButton } from '../../components/copy-button';
import { Panel } from '../../components/panel';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun } from '../../hooks/use-run-detail';
import { appRunCommand } from '../../format';
import {
  worktreeCode,
  worktreeCodeMuted,
  worktreeHint,
  worktreeLabel,
  worktreeRow,
  worktreeStrip,
  worktreeUrl,
} from './run-detail.css';

export function WorktreeStrip({ run }: { run: DetailRun }) {
  const worktree = run.worktree;
  if (worktree === null) return null;
  const gone = worktree.removed || !worktree.exists;
  const command = !gone && run.app_run !== null ? appRunCommand(worktree.path, run.app_run) : null;
  const url = !gone && run.app_run !== null ? run.app_run.url : null;
  return (
    <Panel as="section" pad="strip" className={worktreeStrip}>
      <div className={worktreeRow}>
        <span className={worktreeLabel}>WORKTREE</span>
        <span className={gone ? `${worktreeCode} ${worktreeCodeMuted}` : worktreeCode} data-testid="run-detail.worktree.path">{worktree.path}</span>
        {gone
          ? <StatusBadge tone="amber" size="detail" dot testId="run-detail.worktree.removed">removed</StatusBadge>
          : <CopyButton text={worktree.path} label="Copy" testId="run-detail.worktree.copy" />}
      </div>
      {command === null ? null : (
        <div className={worktreeRow}>
          <span className={worktreeLabel}>RUN APP</span>
          <span className={worktreeCode} data-testid="run-detail.worktree.command">{command}</span>
          <CopyButton text={command} label="Copy" testId="run-detail.worktree.command-copy" />
          {url === null ? null : (
            <>
              <span className={worktreeHint}>After you start it, open</span>
              <a className={worktreeUrl} data-testid="run-detail.worktree.url" href={url}>{`${url} \u2197`}</a>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
