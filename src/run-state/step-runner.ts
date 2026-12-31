import { createHash } from 'node:crypto';

import { permissionRefusal, refusalParts } from '../adapters/permission-refusal.js';
import type { Budget } from '../cost/budget.js';
import { openRunHistory } from '../event-log/history.js';
import { readPayload } from '../event-log/payloads.js';
import { parseStepName } from '../event-log/step-id.js';
import { jsonText } from '../platform/json.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { openConversation } from '../run-folder/conversation.js';
import { savePrompt } from '../run-folder/prompts.js';
import { openScreenshots, type ScreenshotTap } from '../run-folder/screenshots.js';
import { openStepArtifacts } from '../run-folder/step-artifacts.js';
import type { StepExitReason, StepRequest, StepResult, WorkerRuntime } from '../worker-runtime/types.js';
import { openWriteScope, type GuardOutcome } from '../write-scope/guard.js';
import type { Run } from '../session/run.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { isoNow, type RunStateContext, type RunStatus } from './context.js';
import { assertNotKilled, isCancelled } from './transition.js';

export interface StepSpec {
  stepId: string;
  role: string;
  model: string;
  prompt: string;
  /** The runtime writes the prompt of each model call itself, so a retry does not add the parse error to `prompt`. */
  ownPrompts?: boolean;
  readOnly?: boolean;
  outputSchema?: unknown;
  /** Defaults to 15 minutes. */
  timeoutMs?: number;
  /** The CLI session of an earlier attempt, passed to the first new attempt of this step (resume). */
  resumeSessionId?: string;
}

export interface RunStepsOptions {
  run: Run;
  runtime: WorkerRuntime;
  /** The phase the steps belong to; the run is moved into it first. */
  phase: RunStatus;
  /** The run's worktree. */
  cwd: string;
  steps: readonly StepSpec[];
  /** When present, each step is snapshotted before it starts and checked after it returns. */
  writeScope?: WriteScopeOptions;
  /** When present, usage is normalised and the run's caps are enforced after each step. */
  budget?: Budget;
  /** Ids of steps that are started again even though their last attempt is done (`factory resume --from`). */
  rerun?: readonly string[];
}

interface StepStop {
  stepId: string;
  model: string;
  /** The worker's text. Empty when the step stopped without one. */
  rawText: string;
}

export interface RunStepsOutcome {
  /** The run status when the call returns. */
  status: RunStatus;
  /** Ids of the steps that were started, in order. */
  ran: readonly string[];
  /** Ids of the steps that were already checkpointed as done and were not started again. */
  skipped: readonly string[];
  /** Set when a step itself stopped the run. A cap that stops after a clean step leaves this out. */
  stop?: StepStop;
}

const DEFAULT_TIMEOUT_MS = 15 * 60_000;

/** The run status for a step that ended with this exit reason. Anything else needs a human. */
interface StopForExit {
  readonly [reason: string]: RunStatus;
}

const STOP_FOR_EXIT_REASON: StopForExit = {
  timeout: 'timeout',
  budget: 'budget',
  killed: 'killed',
  breach: 'breach',
  cost_missing: 'cost_missing',
};

/** A worker result, or the same result ended as a write-scope breach. */
type AttemptResult = Omit<StepResult, 'exitReason'> & { exitReason: StepExitReason | 'breach' | 'cost_missing' };

function inputHash(spec: StepSpec, prompt: string): string {
  const input = JSON.stringify([spec.role, spec.model, prompt, spec.readOnly ?? false, spec.outputSchema ?? null]);
  return createHash('sha256').update(input).digest('hex');
}

/** Whether the latest attempt of the step is done. An earlier done attempt does not count once a newer one exists. */
function isStepDone({ reader }: RunStateContext, runId: string, stepId: string): boolean {
  return openRunHistory(reader, runId).latestAttempt(stepId)?.status === 'done';
}

function retryPrompt(spec: StepSpec, parseError: string | undefined): string {
  if (spec.ownPrompts) return spec.prompt;
  return `${spec.prompt}\n\nYour previous reply could not be parsed: ${parseError ?? 'invalid structured output'}\nReply again with valid JSON only.`;
}

/** The step's timeout, tightened to the wall-clock left in the run when caps are enforced. */
function stepTimeout(options: RunStepsOptions, spec: StepSpec): number {
  const own = spec.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return options.budget === undefined ? own : Math.min(own, options.budget.remainingMs());
}

/** Records the usage of a finished attempt. A successful step that lacks an expected usage field ends as `cost_missing`. */
function withUsage(options: RunStepsOptions, spec: StepSpec, attempt: number, result: AttemptResult): AttemptResult {
  if (options.budget === undefined) {
    return result;
  }
  const step = { runId: options.run.runId, stepId: spec.stepId, attempt, role: spec.role, model: spec.model };
  return options.budget.record(step, result) ? { ...result, exitReason: 'cost_missing' } : result;
}

/** Writes a `running` checkpoint, starts the step, and returns its result. A thrown start marks the step failed. */
async function startAttempt(
  options: RunStepsOptions,
  spec: StepSpec,
  attempt: number,
  prompt: string,
  resumeSessionId: string | undefined,
): Promise<AttemptResult> {
  const { run, runtime, cwd } = options;
  const { log } = run.context;
  const runId = run.runId;
  const base = { run_id: runId, step: spec.stepId, attempt };
  log.upsertStep({
    ...base,
    role: spec.role,
    model: spec.model,
    status: 'running',
    input_hash: inputHash(spec, prompt),
    started_at: isoNow(run.context),
  });
  const optionalRequest: Partial<Pick<StepRequest, 'resumeSessionId' | 'outputSchema'>> = {};
  if (resumeSessionId !== undefined) optionalRequest.resumeSessionId = resumeSessionId;
  if (spec.outputSchema !== undefined) optionalRequest.outputSchema = spec.outputSchema;
  const request: StepRequest = {
    runId,
    stepId: spec.stepId,
    attempt,
    role: spec.role,
    model: spec.model,
    prompt,
    cwd,
    readOnly: spec.readOnly ?? false,
    ...optionalRequest,
    timeoutMs: stepTimeout(options, spec),
    env: {},
  };
  let shots: ScreenshotTap | undefined;
  try {
    const captures = runtime.id === 'cursor-agent' || runtime.id === 'opencode';
    let started: GuardOutcome<StepResult>;
    try {
      if (prompt !== '' || captures) {
        const { repo, ticket } = run;
        // Attempt 1 is runs/<runId>/prompts/<step>.md; a later attempt is runs/<runId>/prompts/<step>-<n>.md so the earlier file stays.
        const step = openStepArtifacts(
          { env: run.context.env, repo, ticket, runId },
          spec.stepId,
          attempt,
        ).stem;
        if (captures && parseStepName(spec.stepId)?.kind === 'build') {
          shots = openScreenshots({ env: run.context.env, repo, ticket, runId, step, deps: run.context.deps });
          // The inbox is outside the worktree, so chrome-devtools can write it and write-scope does not see it.
          if (runtime.id === 'cursor-agent') {
            request.prompt = `${prompt}\nBrowser screenshots: call chrome-devtools take_screenshot with format png and an absolute filePath ending in .png inside ${shots.dir} (FACTORY_SCREENSHOTS_DIR). Factory copies those PNGs itself and leaves them in that directory until the step ends. Do not write screenshots in the worktree.`;
            request.env = { FACTORY_SCREENSHOTS_DIR: shots.dir };
          }
        }
        if (prompt !== '') savePrompt({ env: run.context.env, repo, ticket, runId, step, prompt: request.prompt });
        if (captures) {
          const conversation = openConversation({ env: run.context.env, repo, ticket, runId, step, deps: run.context.deps });
          if (prompt !== '') conversation.appendPrompt(request.prompt, `runs/${runId}/prompts/${step}.md`);
          request.tap = {
            onChunk(stream, text) {
              conversation.tap.onChunk(stream, text);
              try {
                shots?.onChunk(stream, text);
              } catch {
                // A bad image must not fail the step or skip the conversation tap.
              }
            },
            onClose(close) {
              try {
                shots?.onClose();
              } catch {
                // A bad image must not fail the step or skip the conversation tap.
              }
              conversation.tap.onClose(close);
            },
          };
        }
      }
      started =
        options.writeScope === undefined
          ? { result: await runtime.start(request).result, breach: false }
          : await openWriteScope({ context: run.context, runId }, options.writeScope).guard(
              { role: spec.role, stepId: spec.stepId, attempt, cwd },
              () => runtime.start(request).result,
            );
    } finally {
      try {
        shots?.onClose();
      } catch {
        // Removing the inbox must not fail the step.
      }
    }
    // A breach outranks every other exit reason: the step is recorded as failed and the run stops.
    // A worker that `factory kill` or `factory abandon` stopped looks like a failed one, so the stored status decides.
    const result: StepResult = 'error' in started
      ? { exitReason: 'exit_nonzero', rawText: started.error.message, durationMs: 0, processes: [] }
      : started.result;
    const killed = result.exitReason !== 'ok' && isCancelled(run.status());
    const checked: AttemptResult = started.breach || killed ? { ...result, exitReason: started.breach ? 'breach' : 'killed' } : result;
    return withUsage(options, spec, attempt, checked);
  } catch (error) {
    log.upsertStep({ ...base, status: 'failed', exit_reason: 'error', ended_at: isoNow(run.context) });
    throw error;
  }
}

/** The finished step is written before anything else happens. */
function checkpoint(options: RunStepsOptions, stepId: string, attempt: number, result: AttemptResult, exitReason: string): void {
  type SessionColumn = { cli_session_id: string };
  const session: Partial<SessionColumn> = {};
  if (result.sessionId !== undefined) session.cli_session_id = result.sessionId;
  options.run.context.log.upsertStep({
    run_id: options.run.runId,
    step: stepId,
    attempt,
    status: exitReason === 'ok' ? 'done' : 'failed',
    exit_reason: exitReason,
    ...session,
    ended_at: isoNow(options.run.context),
  });
}

/** One `step_refusal` when the captured output names a refused tool call. Nothing is written when it does not. */
function recordRefusal(options: RunStepsOptions, spec: StepSpec, attempt: number, result: AttemptResult): void {
  const line = permissionRefusal(result.rawText, '');
  if (line === undefined) return;
  const parts = refusalParts(line);
  // The agent wrote this path, so it can be any argument. The event log does not redact a path.
  const path = parts.path === null ? null : redactText(parts.path, collectSecretValues(options.run.context.env));
  options.run.context.log.appendEvent({
    run_id: options.run.runId,
    step: spec.stepId,
    attempt,
    type: 'step_refusal',
    payload: { ...parts, path },
  });
}

/** Text to append to a stop message when this run has a `step_refusal`. Empty when it does not. */
export function refusalSuffix(reader: RunStateContext['reader'], runId: string): string {
  const row = reader.query(
    "SELECT payload_json FROM events WHERE run_id = ? AND type = 'step_refusal' ORDER BY id DESC LIMIT 1",
    runId,
  )[0];
  if (row === undefined || !jsonText.safeParse(row.payload_json).success) return '';
  const { tool, path, reason } = readPayload(row, 'step_refusal');
  const named = tool !== null && path !== null ? ` ${tool} ${path}` : '';
  return ` The agent refused${named}: ${reason}`;
}

/** Writes the checkpoint of a finished attempt. Returns the stop status, or undefined when the step is done. */
function conclude(options: RunStepsOptions, stepId: string, attempt: number, result: AttemptResult): RunStatus | undefined {
  checkpoint(options, stepId, attempt, result, result.exitReason);
  return result.exitReason === 'ok' ? undefined : (STOP_FOR_EXIT_REASON[result.exitReason] ?? 'needs_human');
}

interface StepEnd {
  status: RunStatus;
  rawText: string;
}

/** Runs one step, with exactly one retry on malformed output. Returns the stop, or undefined when the step is done. */
async function runStep(options: RunStepsOptions, spec: StepSpec): Promise<StepEnd | undefined> {
  const first = (openRunHistory(options.run.context.reader, options.run.runId).latestAttempt(spec.stepId)?.attempt ?? 0) + 1;
  const firstResult = await startAttempt(options, spec, first, spec.prompt, spec.resumeSessionId);
  recordRefusal(options, spec, first, firstResult);
  if (firstResult.exitReason !== 'malformed') {
    const status = conclude(options, spec.stepId, first, firstResult);
    return status === undefined ? undefined : { status, rawText: firstResult.rawText };
  }
  checkpoint(options, spec.stepId, first, firstResult, 'malformed');

  const second = first + 1;
  const retry = await startAttempt(options, spec, second, retryPrompt(spec, firstResult.parseError), firstResult.sessionId);
  recordRefusal(options, spec, second, retry);
  if (retry.exitReason === 'malformed') {
    checkpoint(options, spec.stepId, second, retry, 'schema_invalid');
    return { status: 'needs_human', rawText: retry.rawText };
  }
  const status = conclude(options, spec.stepId, second, retry);
  return status === undefined ? undefined : { status, rawText: retry.rawText };
}

/**
 * Moves the run into `phase`, then runs the steps in order through `WorkerRuntime.start`. A step that is
 * already checkpointed as done is skipped (continue), unless its id is in `rerun`. Each finished step is written to `steps` before the
 * next one starts. Malformed structured output is retried once with the parse error attached and the
 * session resumed; a second failure ends the step as `schema_invalid`. A step that does not finish moves
 * the run to a stop status (`timeout`, `budget` and `breach` map to their own, anything else to `needs_human`).
 *
 * With `budget`, the usage of every attempt is written as a `usage` event flagged `reported` or `estimated`, and a
 * successful step that lacks an expected usage field ends as `cost_missing` (see `src/cost`). The run's caps are
 * checked before and after each step: reaching `cap_usd_effective` stops the run as `budget`, reaching the wall-clock
 * cap, the flow's minutes plus any minutes added on resume, as `timeout`, with the worktree kept and the next action recorded. Each step's timeout is tightened to
 * the wall-clock left in the run.
 *
 * A run that `factory kill` stopped while a step ran ends here as `killed` and starts no further step. One that
 * `factory abandon` ended throws `run_killed`.
 *
 * With `writeScope`, every started attempt is snapshotted before the worker and checked after it returns or throws. A
 * path the step's role may not change is restored, and the step ends as `breach` (see `src/write-scope`).
 */
export async function runSteps(options: RunStepsOptions): Promise<RunStepsOutcome> {
  const { run, phase, steps } = options;
  run.transition(phase);
  const ran: string[] = [];
  const skipped: string[] = [];
  for (const spec of steps) {
    if (isStepDone(run.context, run.runId, spec.stepId) && !options.rerun?.includes(spec.stepId)) {
      skipped.push(spec.stepId);
      continue;
    }
    // A run that is already at a cap does not start another step.
    const capped = options.budget === undefined ? undefined : options.budget.enforce();
    if (capped !== undefined) {
      run.transition(capped);
      break;
    }
    ran.push(spec.stepId);
    let ended: StepEnd | undefined;
    try {
      ended = await runStep(options, spec);
    } catch (error) {
      assertNotKilled(run.context, run.runId);
      run.transition('needs_human');
      throw error;
    }
    const status = run.status();
    if (status === 'abandoned') assertNotKilled(run.context, run.runId);
    let stop = status === 'killed' ? 'killed' : ended?.status;
    if (stop !== 'killed' && options.budget !== undefined && (stop === undefined || stop === 'timeout')) {
      stop = options.budget.enforce(stop) ?? stop;
    }
    if (stop !== undefined) {
      run.transition(stop);
      const detail = ended !== undefined && ended.status === stop
        ? { stop: { stepId: spec.stepId, model: spec.model, rawText: ended.rawText } }
        : {};
      return { status: run.status(), ran, skipped, ...detail };
    }
  }
  return { status: run.status(), ran, skipped };
}
