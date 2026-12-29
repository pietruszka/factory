import { openRunHistory } from '../event-log/history.js';
import { readPayload } from '../event-log/payloads.js';
import { isoNow, type RunStatus } from '../run-state/context.js';
import type { Run } from '../session/run.js';
import { checkInterrupted } from '../write-scope/guard.js';
import { stopStage } from './stage-stop.js';

/**
 * Before a stopped run goes on: checks the step a crash left unchecked, and ends the run as `breach` when it changed a
 * file it may not. A breach is final, so one on a run that can still be resumed was logged by a process that then died
 * or was killed before it could save the status. `left` is the phase the run stopped in.
 */
export function stopOnInterruptedBreach(run: Run, input: { left: RunStatus; worktree: string }): void {
  const { runId, ticket, context } = run;
  checkInterrupted(context, runId, input.worktree);
  const row = context.reader.query(
    "SELECT step, attempt, payload_json FROM events WHERE run_id = ? AND type = 'write_scope' AND status = 'breach' ORDER BY id DESC LIMIT 1",
    runId,
  )[0];
  if (row === undefined) return;
  const { restored, rejected_tree: tree } = readPayload(row, 'write_scope');
  const step = String(row.step);
  const attempt = Number(row.attempt);
  // A verifier round has no row in `steps`.
  if (openRunHistory(context.reader, runId).latestAttempt(step)?.attempt === attempt) {
    context.log.upsertStep({ run_id: runId, step, attempt, status: 'failed', exit_reason: 'breach', ended_at: isoNow(context) });
  }
  run.transition(input.left, { resume: true });
  run.transition('breach');
  const kept = tree === undefined ? '' : ` The edits that were put back are still in git: git show ${tree}:<path> in the worktree.`;
  stopStage(run, 'breach', {
    code: 'resume',
    name: step,
    where: step,
    detail: ` It was interrupted after it changed ${restored.join(', ')}.${kept}`,
    ...(run.flow === 'C' && {
      next: { next: `Read factory status ${ticket}, then run factory refine ${ticket} again.`, nextCommand: `factory status ${ticket}` },
    }),
  });
}
