import type { DetailRun } from '../../hooks/use-run-detail';
import { processLabel, processLine } from './run-detail.css';

type ProcessRow = DetailRun['processes'][number];

export function LiveProcesses({ processes }: { processes: readonly ProcessRow[] }) {
  const open = processes.filter((row) => row.ended_at === null && row.pid !== null);
  if (open.length === 0) return null;
  return (
    <>
      {open.map((row) => {
        const pid = String(row.pid);
        const prefix = `run-detail.process.${pid}`;
        return (
          <p key={pid} className={processLine} data-testid={prefix}>
            <span className={processLabel}>process</span>
            <span data-testid={`${prefix}.pid`}>{pid}</span>
            <span data-testid={`${prefix}.step`}>{row.step ?? ''}</span>
            <span data-testid={`${prefix}.start`}>{row.started_at ?? ''}</span>
            <span data-testid={`${prefix}.command`}>{row.command ?? ''}</span>
          </p>
        );
      })}
    </>
  );
}
