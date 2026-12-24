import { EXIT_CODES } from '../cli/exit-codes.js';
import { FactoryError } from '../platform/errors.js';
import { writeEvidenceDiff } from '../run-folder/evidence.js';
import { stop, type Run } from '../session/run.js';
import { requireWorktree } from '../worktree/handle.js';
import { openWriteScope } from '../write-scope/guard.js';
import type { WriteScopeOptions } from '../write-scope/types.js';

function evidenceNext(ticket: string): string {
  return `The build finished but evidence/diff.patch was not saved. The worktree keeps what the builder changed. Fix the cause, then run factory resume ${ticket}.`;
}

/** Writes `evidence/diff.patch` from the worktree. A failure stops the run `needs_human` as `evidence_diff_failed`. */
export function saveEvidence(run: Run, writeScope: WriteScopeOptions): void {
  const next = evidenceNext(run.ticket);
  const baseCommit = run.baseCommit();
  const indexPath = openWriteScope({ context: run.context, runId: run.runId }, writeScope).tempFile('evidence.index');
  try {
    writeEvidenceDiff({
      env: run.context.env,
      repo: run.repo,
      ticket: run.ticket,
      runId: run.runId,
      diff: requireWorktree(run.context, run.runId, run.ticket).diff({
        baseCommit,
        indexPath,
      }),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    stop(run, 'needs_human', { next });
    throw new FactoryError({
      code: 'evidence_diff_failed',
      message: `The build of ${run.ticket} finished but its diff could not be saved: ${cause}`,
      where: 'evidence/diff.patch',
      next,
      nextCommand: `factory status ${run.ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }
}
