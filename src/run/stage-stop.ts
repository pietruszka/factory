import { EXIT_CODES } from '../cli/exit-codes.js';
import { capFlag, cappedUsdOf } from '../cost/budget.js';
import { readPayload } from '../event-log/payloads.js';
import { FactoryError } from '../platform/errors.js';
import { jsonNumber } from '../platform/json.js';
import { writeReport } from '../run-folder/report.js';
import type { RunStatus } from '../run-state/context.js';
import { abandonThenPlan, recoveryOf } from '../run-state/pre-approval-next.js';
import { refusalSuffix } from '../run-state/step-runner.js';
import { hasRunStop, stop, workName, type Run } from '../session/run.js';
import { recordedWorktree } from '../worktree/recorded.js';

interface StageStop {
  /** The error code without its ending: `fix` gives `fix_breach` or `fix_stopped`. */
  code: string;
  /** The step as the message names it. */
  name: string;
  where: string;
  /** What the step worked on. The ticket when left out. */
  subject?: string;
  /** Added to the message after the status. A breach names the files it changed when this is left out or empty. */
  detail?: string;
  /** Only for a flow that does not continue with `factory resume`. Saved with the stop and put on the error. */
  next?: { next: string; nextCommand?: string };
}

/** The paths the write scope put back at the latest breach, so the message can name them. */
function breachPaths({ context, runId }: Run): string {
  const row = context.reader.query(
    "SELECT payload_json FROM events WHERE run_id = ? AND type = 'write_scope' AND status = 'breach' ORDER BY id DESC LIMIT 1",
    runId,
  )[0];
  return row === undefined ? '' : ` It changed ${readPayload(row, 'write_scope').restored.join(', ')}.`;
}

/** The next step saved for a stop when the stage names none. */
function defaultNext(run: Run, status: RunStatus): string {
  const { runId, repo, ticket } = run;
  const { env, reader } = run.context;
  if (status === 'breach') return `factory run ${ticket}`;
  if (recoveryOf({ env, reader, runId, repo, ticket, status }).abandon) return abandonThenPlan(ticket).next;
  if (status !== 'timeout') return `factory resume ${ticket}`;
  const cap = jsonNumber.safeParse(reader.query('SELECT cap_usd_effective AS cap FROM runs WHERE run_id = ?', runId)[0]?.cap);
  if (cap.success && Number.isFinite(cap.data) && cappedUsdOf(reader, runId) >= cap.data) return `factory resume ${ticket} --minutes +15 ${capFlag(reader, runId)}`;
  return `factory resume ${ticket} --minutes +15`;
}

/**
 * Ends a stage whose step stopped as `status`: saves one `run_stop` with the next step, unless a cap or the plan step
 * already saved one for this stop, writes `report.md` when the run has a worktree, and throws the refusal.
 */
export function stopStage(run: Run, status: RunStatus, stage: StageStop): never {
  const { runId, ticket } = run;
  const { env, reader } = run.context;
  if (!hasRunStop(run)) stop(run, status, { next: stage.next?.next ?? defaultNext(run, status) });
  const worktreePath = recordedWorktree(reader, runId);
  if (worktreePath !== undefined) writeReport({ env, log: reader, runId, worktreePath });
  const breach = status === 'breach';
  const { next, nextCommand } = stage.next ?? {
    next: `Check the run with \`factory status ${ticket}\`.`,
    nextCommand: `factory status ${ticket}`,
  };
  throw new FactoryError({
    code: `${stage.code}_${breach ? 'breach' : 'stopped'}`,
    message: `The ${stage.name} step for ${stage.subject ?? workName(run)} stopped as ${status}.${stage.detail || (breach ? breachPaths(run) : '')}${refusalSuffix(reader, runId)}`,
    where: stage.where,
    next,
    nextCommand,
    exitCode: breach ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
  });
}
