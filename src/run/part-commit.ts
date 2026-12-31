import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import { flowCaps } from '../cost/caps.js';
import { FactoryError } from '../platform/errors.js';
import type { ApprovedPlan } from '../run-state/approved-plan.js';
import { partText } from '../run-state/parts.js';
import { assertNotKilled } from '../run-state/transition.js';
import { stop, type Run } from '../session/run.js';
import { requireWorktree } from '../worktree/handle.js';

/** Starts part `part` of the plan. From here on steps, loops, caps and the diff are those of this part. */
function startPart(run: Run, { parts }: Pick<ApprovedPlan, 'parts'>, part: number, baseCommit: string): void {
  const own = parts[part - 1];
  if (own === undefined) throw new Error(`The plan has no part ${part}.`);
  const title = own.title.replace(/\s+/g, ' ').trim();
  run.context.log.appendEvent({ run_id: run.runId, type: 'part_started', payload: { part, total: parts.length, title, base_commit: baseCommit } });
}

/** Starts the first part of a plan that has several. Does nothing for a plan with one part, and on a resume. */
export function startFirstPart(run: Run, plan: Pick<ApprovedPlan, 'parts'>): void {
  if (plan.parts.length === 1 || run.part() !== undefined) return;
  // Not `runs.base_commit`: a resume moves that to HEAD.
  startPart(run, plan, 1, requireWorktree(run.context, run.runId, run.ticket).startCommit() ?? run.baseCommit());
}

/**
 * Commits the worktree as the one commit of the current part. Gives its id and what writes its `part_committed` event, or
 * undefined when there is no part or it has that event. A crash before the event makes the next call replace the commit.
 */
function commitWork(run: Run): { commit: string; record: () => void } | undefined {
  const { ticket, runId } = run;
  const { log, reader } = run.context;
  const part = run.part();
  if (part === undefined) return undefined;
  const saved = reader.query("SELECT 1 AS ok FROM events WHERE run_id = ? AND type = 'part_committed' AND id > ? LIMIT 1", runId, part.id);
  if (saved.length > 0) return undefined;
  assertNotKilled(run.context, runId);
  const tree = requireWorktree(run.context, runId, ticket);
  const committed = tree.commitAll(`feat(${ticket}): ${part.title} (part ${part.part} of ${part.total})`, part.base_commit);
  if (!committed.ok) {
    const message = `git ${committed.step} failed for ${ticket} ${partText(part)}: ${committed.stderr}`;
    const next = `${message} Fix the cause, then run factory resume ${ticket}.`;
    stop(run, 'needs_human', { next, worktreePath: tree.path });
    throw new FactoryError({ code: 'part_commit_failed', message, where: 'commit', next, nextCommand: `factory status ${ticket}`, exitCode: EXIT_CODES.needsAttention });
  }
  const commit = tree.head(ticket);
  return {
    commit,
    record: () => void log.appendEvent({ run_id: runId, type: 'part_committed', payload: { part: part.part, title: part.title, commit } }),
  };
}

/** Commits the last part. Does nothing for a plan with one part, and when it is already committed. */
export function commitLastPart(run: Run): void {
  commitWork(run)?.record();
}

/** Commits the current part and goes back to `building` with the next one, which gets the flow's caps again. */
export function nextPart(run: Run, input: { config: Config; plan: Pick<ApprovedPlan, 'parts'> }): void {
  const { log } = run.context;
  const part = run.part();
  const done = commitWork(run);
  if (part === undefined || done === undefined) throw new Error('nextPart needs a part that is not committed yet.');
  // At once, so that a crash cannot leave the run in `reviewing` with a part that is not built.
  log.atomically(() => {
    done.record();
    startPart(run, input.plan, part.part + 1, done.commit);
    log.updateRunCap(run.runId, flowCaps(input.config.caps, run.flow).usd);
    run.transition('building', { nextPart: true });
  });
}
