import { EXIT_CODES } from '../cli/exit-codes.js';
import { FactoryError } from '../platform/errors.js';
import { writeEvidenceDiff } from '../run-folder/evidence.js';
import { stop, type Run } from '../session/run.js';
import { requireWorktree } from '../worktree/handle.js';
import type { WriteScopeOptions } from '../write-scope/types.js';

function evidenceNext(ticket: string): string {
  return `evidence/diff.patch was not saved. The worktree keeps what the builder changed. Fix the cause, then run factory resume ${ticket}.`;
}

/** Writes `evidence/diff.patch` from the worktree: the changes since `baseCommit`, by default those of the run or of its current plan part. A failure stops the run `needs_human` as `evidence_diff_failed`. */
export function saveEvidence(run: Run, writeScope: WriteScopeOptions, baseCommit = run.part()?.base_commit ?? run.baseCommit()): void {
  const next = evidenceNext(run.ticket);
  try {
    writeEvidenceDiff({
      env: run.context.env,
      repo: run.repo,
      ticket: run.ticket,
      runId: run.runId,
      diff: requireWorktree(run.context, run.runId, run.ticket).diff({
        baseCommit,
        tempDir: writeScope.tempDir,
      }),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    stop(run, 'needs_human', { next });
    throw new FactoryError({
      code: 'evidence_diff_failed',
      message: `The diff of ${run.ticket} could not be saved: ${cause}`,
      where: 'evidence/diff.patch',
      next,
      nextCommand: `factory status ${run.ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }
}
