import { StatusBadge } from '../../components/status-badge';
import type { DetailRun } from '../../hooks/use-run-detail';
import { appRunCommand } from '../../format';
import {
  worktreeCode,
  worktreeCodeMuted,
  worktreeCopy,
  worktreeLabel,
  worktreeRow,
  worktreeStrip,
  worktreeUrl,
} from './run-detail.css';

function copyText(value: string): void {
  void navigator.clipboard.writeText(value);
}

export function WorktreeStrip({ run }: { run: DetailRun }) {
  const worktree = run.worktree;
  if (worktree === null) return null;
  const gone = worktree.removed || !worktree.exists;
  const command = !gone && run.app_run !== null ? appRunCommand(worktree.path, run.app_run.command) : null;
  const url = !gone && run.app_run !== null ? run.app_run.url : null;
  return (
    <section className={worktreeStrip}>
      <div className={worktreeRow}>
        <span className={worktreeLabel}>WORKTREE</span>
        <span className={gone ? `${worktreeCode} ${worktreeCodeMuted}` : worktreeCode} data-testid="run-detail.worktree.path">{worktree.path}</span>
        {gone
          ? <StatusBadge tone="amber" size="detail" dot testId="run-detail.worktree.removed">removed</StatusBadge>
          : <button type="button" className={worktreeCopy} data-testid="run-detail.worktree.copy" onClick={() => copyText(worktree.path)}>Copy</button>}
      </div>
      {command === null ? null : (
        <div className={worktreeRow}>
          <span className={worktreeLabel}>RUN APP</span>
          <span className={worktreeCode} data-testid="run-detail.worktree.command">{command}</span>
          <button type="button" className={worktreeCopy} data-testid="run-detail.worktree.command-copy" onClick={() => copyText(command)}>Copy</button>
          {url === null ? null : (
            <a className={worktreeUrl} data-testid="run-detail.worktree.url" href={url}>{`${url} \u2197`}</a>
          )}
        </div>
      )}
    </section>
  );
}
