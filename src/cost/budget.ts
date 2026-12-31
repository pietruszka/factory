import { readPayload } from '../event-log/payloads.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import { isJsonValue, jsonNumber } from '../platform/json.js';
import { writeReport } from '../run-folder/report.js';
import type { RunStateContext, RunStatus } from '../run-state/context.js';
import { abandonThenPlan, fac101PlanningTimeout, recoveryOf } from '../run-state/pre-approval-next.js';
import { approvalWaitMs, stoppedMs } from '../run-state/stopped-ms.js';
import type { Run } from '../session/run.js';
import { currentPart, partText } from '../run-state/parts.js';
import type { StepResult } from '../worker-runtime/types.js';
import { worktreePath } from '../worktree/path.js';
import { formatUsd } from './format.js';
import { reportedUsageColumns } from './price-table.js';
import type { CostOptions } from './types.js';
import { normaliseUsage } from './usage.js';

export interface CheckCapsOptions extends Pick<RunStateContext, 'deps' | 'reader' | 'env'> {
  runId: string;
  /** The flow's wall-clock cap in minutes. */
  minutes: number;
}

export type CapVerdict =
  | { kind: 'within'; spentUsd: number; elapsedMs: number }
  | { kind: 'budget'; spentUsd: number; capUsd: number; elapsedMs: number; next: string }
  | { kind: 'timeout'; spentUsd: number; capMinutes: number; elapsedMs: number; next: string };

const MINUTE_MS = 60_000;
const STOP_EVENT = 'run_stop';

type StopValue = null | boolean | number | string | readonly StopValue[] | { [key: string]: StopValue };

interface StopPayload {
  next: string;
  [key: string]: StopValue;
}

interface UsageStep {
  runId: string;
  stepId: string;
  attempt: number;
  role: string;
  model: string;
}

interface WallClockInput extends Pick<RunStateContext, 'deps' | 'reader'> {
  runId: string;
}

interface WallClock {
  /** Cap time: since `runs.started_at`, without stop intervals and without `awaiting_approval`. */
  elapsedMs: number;
  /** Whole minutes summed from `resumed` payloads. */
  addedMinutes: number;
}

export interface Budget {
  /** The wall-clock left in the run, never below 1 ms. */
  remainingMs(): number;
  /**
   * Checks the run's caps. A reached cap is recorded with its next action, the run moves to that status,
   * and the status is returned. With `explains`, a cap is recorded only when it matches an already known stop.
   */
  enforce(explains?: RunStatus): 'budget' | 'timeout' | undefined;
  /**
   * Normalises the usage of a finished attempt and writes a `usage` event when a dollar figure was produced.
   * Returns true when an expected field of a successful step is missing.
   */
  record(step: UsageStep, result: Pick<StepResult, 'usage' | 'costUsd'> & { exitReason: string }): boolean;
  /** The dollars spent by every attempt of the run. */
  spent(): number;
  /**
   * The dollar cap after `usd`, or undefined when `usd` is absent. Refuses a raise that would already be met.
   * Writes nothing.
   */
  raise(input: { usd?: number; minutes?: number }): number | undefined;
}

function budgetNext(who: string, ticket: string, spentUsd: number, capUsd: number, abandon: boolean, flag: string): string {
  const head = `${who} spent ${formatUsd(spentUsd)} and reached its ${formatUsd(capUsd)} cap. The worktree is kept.`;
  if (abandon) return `${head} ${abandonThenPlan(ticket).next}`;
  return `${head} To continue, raise the cap explicitly: factory resume ${ticket} ${flag}.`;
}

function timeoutNext(who: string, ticket: string, elapsedMs: number, capMinutes: number, abandon: boolean): string {
  const head = `${who} used ${Math.floor(elapsedMs / MINUTE_MS)} min and reached its ${capMinutes} min wall-clock cap. The worktree is kept. Dollars do not extend minutes.`;
  if (abandon) return `${head} ${abandonThenPlan(ticket).next}`;
  return `${head} To continue, raise the wall-clock cap explicitly: factory resume ${ticket} --minutes +15.`;
}

function stopRecovery(env: NodeJS.ProcessEnv, reader: RunStateContext['reader'], runId: string, ticket: string, repo: string) {
  const status = String(reader.query('SELECT status FROM runs WHERE run_id = ?', runId)[0]?.status ?? '');
  return { status, ...recoveryOf({ env, reader, runId, repo, ticket, status }) };
}

/** The dollars spent by every attempt of the run: the sum of the events that carry a `cost_usd`. */
export function spentUsdOf(reader: RunStateContext['reader'], runId: string): number {
  return Number(
    reader.query('SELECT SUM(cost_usd) AS total FROM events WHERE run_id = ? AND cost_usd IS NOT NULL', runId)[0]?.total ?? 0,
  );
}

/** Caps count per plan part, so only what came after the current part began. Part 1 also carries the planning. Zero for a plan with one part. */
function capsFrom(reader: RunStateContext['reader'], runId: string): { id: number; startedAt?: string } {
  const part = currentPart(reader, runId);
  return part === undefined || part.part === 1 ? { id: 0 } : part;
}

/** Who a cap message is about: the run, or the plan part when there are several. */
function whoOf(reader: RunStateContext['reader'], runId: string): string {
  const part = currentPart(reader, runId);
  return part === undefined ? 'The run' : `P${partText(part).slice(1)}`;
}

/** The dollars that count against the cap: those of the run, or of the current part when the plan has several. */
export function cappedUsdOf(reader: RunStateContext['reader'], runId: string): number {
  return Number(
    reader.query('SELECT SUM(cost_usd) AS total FROM events WHERE run_id = ? AND id > ? AND cost_usd IS NOT NULL', runId, capsFrom(reader, runId).id)[0]?.total ?? 0,
  );
}

/** The dollars left under the stored cap. Undefined when the run has none. */
export function capLeftUsd(reader: RunStateContext['reader'], runId: string): number | undefined {
  const cap = jsonNumber.safeParse(reader.query('SELECT cap_usd_effective AS cap FROM runs WHERE run_id = ?', runId)[0]?.cap);
  return cap.success ? cap.data - cappedUsdOf(reader, runId) : undefined;
}

/** A `--cap` flag that a resume accepts: it lifts the stored cap above what the run spent, by at least $2. */
export function capFlag(reader: RunStateContext['reader'], runId: string): string {
  const cap = jsonNumber.safeParse(reader.query('SELECT cap_usd_effective AS cap FROM runs WHERE run_id = ?', runId)[0]?.cap);
  return `--cap '+$${Math.max(2, Math.ceil(cappedUsdOf(reader, runId) - (cap.data ?? 0)) + 1)}'`;
}

const runNotFound = (runId: string): FactoryError =>
  new FactoryError({
    code: 'run_not_found',
    message: `There is no run ${runId} in the event log.`,
    where: runId,
    next: 'Pass the run_id of a run that was recorded in the event log.',
    exitCode: 2,
  });

function statusRows(reader: RunStateContext['reader'], runId: string, after: number) {
  return reader.query('SELECT started_at, payload_json FROM events WHERE run_id = ? AND type = ? AND id > ? ORDER BY id', runId, 'run_status', after);
}

/** The whole minutes granted by `resumed` events (`--minutes`). */
function addedMinutes(reader: RunStateContext['reader'], runId: string, after: number): number {
  let total = 0;
  for (const row of reader.query('SELECT payload_json FROM events WHERE run_id = ? AND type = ? AND id > ? ORDER BY id', runId, 'resumed', after)) {
    total += readPayload(row, 'resumed').minutes_added ?? 0;
  }
  return total;
}

/** A run that never stopped, never waited, and was never resumed has `deps.now()` minus `runs.started_at`. */
function wallClock({ deps, reader, runId }: WallClockInput): WallClock {
  const now = deps.now();
  const run = reader.query('SELECT started_at FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) throw runNotFound(runId);
  const from = capsFrom(reader, runId);
  const rows = statusRows(reader, runId, from.id);
  return {
    elapsedMs: now - Date.parse(from.startedAt ?? String(run.started_at)) - stoppedMs(rows, now) - approvalWaitMs(rows, now),
    addedMinutes: addedMinutes(reader, runId, from.id),
  };
}

function clockOf(deps: Deps, reader: RunStateContext['reader'], runId: string): WallClock {
  return wallClock({ deps, reader, runId });
}

/**
 * Sums the cost of every attempt of the run (events with a `cost_usd`; an event without one adds nothing) and
 * the wall-clock, and compares them with `runs.cap_usd_effective` and `minutes` plus the minutes granted on
 * resume. Reaching a cap counts. A run without `cap_usd_effective` has no dollar cap. With several plan parts, only the
 * dollars, the time and the added minutes of the current part count.
 */
export function checkCaps({ deps, reader, env, runId, minutes }: CheckCapsOptions): CapVerdict {
  const run = reader.query('SELECT ticket, repo, status, cap_usd_effective FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) throw runNotFound(runId);
  const ticket = String(run.ticket);
  const spentUsd = cappedUsdOf(reader, runId);
  const who = whoOf(reader, runId);
  const clock = clockOf(deps, reader, runId);
  const { elapsedMs } = clock;
  const capMinutes = minutes + clock.addedMinutes;
  const parsedCap = jsonNumber.safeParse(run.cap_usd_effective);
  const capUsd = parsedCap.success ? parsedCap.data : undefined;
  const recovery = stopRecovery(env, reader, runId, ticket, String(run.repo));
  if (capUsd !== undefined && spentUsd >= capUsd) {
    return { kind: 'budget', spentUsd, capUsd, elapsedMs, next: budgetNext(who, ticket, spentUsd, capUsd, recovery.abandon, capFlag(reader, runId)) };
  }
  if (elapsedMs >= capMinutes * MINUTE_MS) {
    const abandon = fac101PlanningTimeout(recovery.status, recovery.left, recovery.missingPlan) ? false : recovery.abandon;
    return { kind: 'timeout', spentUsd, capMinutes, elapsedMs, next: timeoutNext(who, ticket, elapsedMs, capMinutes, abandon) };
  }
  return { kind: 'within', spentUsd, elapsedMs };
}

/** Writes why a run stopped and what to do next. The run report prints `next` under `## Next action`. */
function recordStop(context: RunStateContext, runId: string, status: RunStatus, payload: StopPayload): void {
  context.log.appendEvent({ run_id: runId, type: STOP_EVENT, status, payload });
}

function recordUsage(
  context: RunStateContext,
  cost: CostOptions,
  step: UsageStep,
  result: Pick<StepResult, 'usage' | 'costUsd'> & { exitReason: string },
  ticket: string,
  repo: string,
): boolean {
  const outcome = normaliseUsage({ result, model: step.model, rateTable: cost.rateTable, expectedUsage: cost.expectedUsage });
  if (outcome.kind === 'priced') {
    const usage = isJsonValue(result.usage) ? result.usage : null;
    context.log.appendEvent({
      run_id: step.runId,
      type: 'usage',
      step: step.stepId,
      attempt: step.attempt,
      role: step.role,
      model: step.model,
      cost_usd: outcome.costUsd,
      usage_source: outcome.usageSource,
      ...reportedUsageColumns(usage),
    });
  }
  if (outcome.kind !== 'missing' || result.exitReason !== 'ok') {
    return false;
  }
  const fields = outcome.fields.join(', ');
  const recovery = recoveryOf({
    env: context.env,
    reader: context.reader,
    runId: step.runId,
    repo,
    ticket,
    status: String(context.reader.query('SELECT status FROM runs WHERE run_id = ?', step.runId)[0]?.status ?? ''),
  });
  const after = recovery.abandon ? abandonThenPlan(ticket).next : 'resume the run.';
  recordStop(context, step.runId, 'cost_missing', {
    fields: outcome.fields,
    next: recovery.abandon
      ? `Step ${step.stepId} did not report: ${fields}. Nothing was counted as zero. Fix the usage the CLI reports or the rate_table entry for ${step.model}. ${after}`
      : `Step ${step.stepId} did not report: ${fields}. Nothing was counted as zero. Fix the usage the CLI reports or the rate_table entry for ${step.model}, then resume the run.`,
  });
  return true;
}

/** One budget for the run: remaining time, cap checks, usage, and the resume raise. It stores `cost` and reads the log on each call. */
export function openBudget(run: Run, cost: CostOptions): Budget {
  const { runId, ticket, context } = run;
  const { deps, reader } = context;
  return {
    remainingMs() {
      const clock = clockOf(deps, reader, runId);
      return Math.max((cost.minutes + clock.addedMinutes) * MINUTE_MS - clock.elapsedMs, 1);
    },
    enforce(explains) {
      const verdict = checkCaps({ deps, reader, env: context.env, runId, minutes: cost.minutes });
      if (verdict.kind === 'within' || (explains !== undefined && explains !== verdict.kind)) return undefined;
      recordStop(context, runId, verdict.kind, { spentUsd: verdict.spentUsd, elapsedMs: verdict.elapsedMs, next: verdict.next });
      run.transition(verdict.kind);
      writeReport({
        env: context.env,
        log: reader,
        runId,
        worktreePath: worktreePath(context.env, run.repo, run.ticket, runId),
      });
      return verdict.kind;
    },
    record(step, result) {
      return recordUsage(context, cost, step, result, ticket, run.repo);
    },
    spent() {
      return spentUsdOf(reader, runId);
    },
    raise({ usd, minutes }) {
      const stored = reader.query('SELECT cap_usd_effective AS cap FROM runs WHERE run_id = ?', runId)[0]?.cap;
      const parsedCap = jsonNumber.safeParse(stored);
      const current = parsedCap.success ? parsedCap.data : undefined;
      const raised = usd === undefined ? current : Math.round(((current ?? 0) + usd) * 1e6) / 1e6;
      const spent = cappedUsdOf(reader, runId);
      const part = currentPart(reader, runId);
      const who = part === undefined ? `Run ${runId}` : `Run ${runId}, ${partText(part)},`;
      if (raised !== undefined && spent >= raised) {
        throw refused({
          code: 'cap_reached',
          message: `${who} has spent ${formatUsd(spent)} and its dollar cap is ${formatUsd(raised)}${usd === undefined ? '' : ` after adding ${formatUsd(usd)}`}, so it would stop at once. Nothing was started.`,
          where: 'cap_usd_effective',
          next: `Raise the cap explicitly, for example: factory resume ${ticket} ${capFlag(reader, runId)}.`,
        });
      }
      if (minutes !== undefined) {
        const clock = clockOf(deps, reader, runId);
        const granted = cost.minutes + clock.addedMinutes;
        const proposed = granted + minutes;
        if (clock.elapsedMs >= proposed * MINUTE_MS) {
          const used = Math.floor(clock.elapsedMs / MINUTE_MS);
          throw refused({
            code: 'minutes_reached',
            message: `${who} has used ${used} min of active time and its wall-clock cap would be ${proposed} min after adding ${minutes} min, so it would stop at once. Nothing was started.`,
            where: '--minutes',
            next: `Raise the wall-clock cap explicitly, for example: factory resume ${ticket} --minutes +${used + 1 - granted}.`,
          });
        }
      }
      return usd === undefined ? undefined : raised;
    },
  };
}
