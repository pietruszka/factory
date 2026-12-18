import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import { EVENT_PAYLOAD_SCHEMAS } from '../event-log/payloads.js';
import type { CheckRowInput } from '../event-log/schema.js';
import { judgeGate, runGate, type GateName, type GateRunner } from '../gates/gate.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, internal, refused } from '../platform/errors.js';
import { testFile, type AcCheck } from '../plan/contract.js';
import { openRunFolder } from '../run-folder/folder.js';
import type { RunStateContext } from '../run-state/context.js';
import { refusalSuffix, runSteps, type StepSpec } from '../run-state/step-runner.js';
import { stop, type Run } from '../session/run.js';
import { sessionOf } from '../session/session.js';
import { acCheck, planConformance, type StoredTest } from '../verify/verifier.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import { openWorktreeAt } from '../worktree/handle.js';
import { openWriteScope } from '../write-scope/guard.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { latestBuilderSession } from './builder-session.js';

/** What one pass of the gates and both verifiers needs. */
interface VerifyBase {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
  config: Config;
  worktree: string;
  writeScope: WriteScopeOptions;
  budget: Budget;
  gateRun: GateRunner;
  allowedPaths: readonly string[];
  denyPaths: readonly string[];
  checks: readonly AcCheck[];
}

interface RunVerifyingOptions extends VerifyBase {
  model: string;
  runtime: WorkerRuntime;
}

interface RunVerifyingInput {
  config: Config;
  worktree: string;
  model: string;
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  budget: Budget;
  gateRun: GateRunner;
  plan: { allowedPaths: readonly string[]; denyPaths: readonly string[]; checks: readonly AcCheck[] };
}

interface RecheckOptions extends VerifyBase {
  round: number;
}

interface VerifyResult {
  fixed: boolean;
}

/** The check that failed a round, and the prompt that sends it back to the builder. */
interface RoundFailure {
  name: string;
  reason: string;
  prompt: string;
}

interface HashedFile {
  path: string;
  sha256: string;
}

interface VerifierRow {
  item: string;
  ok: boolean;
  note?: string;
}

interface Verified {
  verifier: 'plan_conformance' | 'ac_check';
  rows: readonly VerifierRow[];
  ok: boolean;
}

interface GateSlot {
  name: GateName;
  command: string | null | undefined;
}

interface ConfiguredGate {
  name: GateName;
  command: string;
}

/** What the round helpers share: the caller's options and what was read once from the run. */
interface VerifyShared {
  run: Run;
  options: VerifyBase;
  context: RunStateContext;
  gates: ConfiguredGate[];
  cwd: string;
  frozenFiles: HashedFile[];
  baseCommit: string;
}

/** Ceiling for one gate command, before the run's remaining wall-clock. */
const GATE_TIMEOUT_MS = 600_000;
const FIX_OUTPUT_CAP = 8000;
const CUT_MARKER = '[earlier output cut; last 8000 characters follow]';
const FIX_LINE = 'Fix the failure. Change only allowed paths. Do not edit a frozen test.';

function configuredGates(config: Config): ConfiguredGate[] {
  const ordered: readonly GateSlot[] = [
    { name: 'lint', command: config.gates.lint },
    { name: 'typecheck', command: config.gates.typecheck },
    { name: 'test', command: config.gates.test },
    { name: 'build', command: config.gates.build },
    { name: 'e2e', command: config.gates.e2e },
  ];
  const gates: ConfiguredGate[] = [];
  for (const slot of ordered) {
    if (slot.command === undefined || slot.command === null || slot.command === '') continue;
    gates.push({ name: slot.name, command: slot.command });
  }
  return gates;
}

/** The same sentences the gate fix step uses, for a gate that fails after a verify fix. */
function gatePrompt(item: string, note: string, output: string): string {
  const shown = output.length <= FIX_OUTPUT_CAP ? output : `${CUT_MARKER}\n${output.slice(output.length - FIX_OUTPUT_CAP)}`;
  return [`Gate ${item} failed.`, `Reason: ${note}.`, 'Output:', shown, FIX_LINE].join('\n');
}

function invalidRecord(ticket: string): never {
  throw refused({
    code: 'frozen_record_invalid',
    message: `The frozen-tests record for ${ticket} cannot be read.`,
    where: 'frozen-tests.json',
    next: 'The record is not valid. Inspect the run folder.',
    nextCommand: `factory status ${ticket}`,
  });
}

/** The files `write_tests` froze. No record means a plan with no test check. */
function readFrozenFiles(options: VerifyBase): HashedFile[] {
  const opened = openRunFolder(options.env, { repo: options.repo, ticket: options.ticket });
  opened.require();
  const path = opened.frozenTests.path;
  if (!existsSync(path)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return invalidRecord(options.ticket);
  }
  const result = EVENT_PAYLOAD_SCHEMAS.frozen_tests.safeParse(parsed);
  if (!result.success) return invalidRecord(options.ticket);
  return result.data.files;
}

/** The test files the plan names that are regular files in the worktree now, with their current hash. */
function presentFiles(worktree: string, checks: readonly AcCheck[]): HashedFile[] {
  const files: HashedFile[] = [];
  for (const check of checks) {
    const path = testFile(check);
    if (path === undefined) continue;
    try {
      const full = join(worktree, path);
      if (!lstatSync(full).isFile()) continue;
      files.push({ path, sha256: createHash('sha256').update(readFileSync(full)).digest('hex') });
    } catch {
      continue;
    }
  }
  return files;
}

function section(verified: Verified): string {
  const lines = verified.rows.length === 0 ? ['inspected_nothing'] : verified.rows.filter((row) => !row.ok).map((row) => `${row.item}: ${row.note ?? 'failed'}`);
  return [`Verifier ${verified.verifier} failed.`, ...lines].join('\n');
}

function failureOf(failed: readonly Verified[]): RoundFailure | undefined {
  const first = failed[0];
  if (first === undefined) return undefined;
  const bad = first.rows.filter((row) => !row.ok);
  return {
    name: first.verifier,
    reason: bad.length === 0 ? 'inspected_nothing' : bad.map((row) => `${row.item}: ${row.note ?? 'failed'}`).join('; '),
    prompt: [...failed.map(section), FIX_LINE].join('\n'),
  };
}

function sharedOf(run: Run, options: VerifyBase): VerifyShared {
  return {
    run,
    options,
    context: run.context,
    gates: configuredGates(options.config),
    cwd: join(options.worktree, options.config.gates_cwd),
    frozenFiles: readFrozenFiles(options),
    baseCommit: run.baseCommit(),
  };
}

function store(
  { options }: VerifyShared,
  verifier: Verified['verifier'],
  rows: readonly VerifierRow[],
  startedAt: string,
): Verified {
  const { deps, log, runId } = options;
  const judgement = judgeGate(rows);
  const { id } = log.appendEvent({
    run_id: runId,
    type: 'verifier',
    started_at: startedAt,
    ended_at: deps.toIso(deps.now()),
    status: judgement.ok ? 'ok' : 'failed',
    payload: { verifier, status: judgement.status },
  });
  if (rows.length > 0) {
    log.appendCheckRows(
      id,
      rows.map((row) => {
        const stored: CheckRowInput = { gate: verifier, item: row.item, ok: row.ok };
        if (row.note !== undefined) stored.note = row.note;
        return stored;
      }),
    );
  }
  return { verifier, rows, ok: judgement.ok };
}

/** Rows on the latest test-gate event, or undefined when that gate has not run. */
function latestTestRows(reader: EventLogReadOnly, runId: string): StoredTest[] | undefined {
  const rows = reader.query(
    `SELECT c.item AS item, c.ok AS ok, c.note AS note
       FROM check_rows c
       JOIN events e ON e.id = c.event_id
      WHERE e.run_id = ?
        AND e.type = 'gate'
        AND c.event_id = (
          SELECT c2.event_id
            FROM check_rows c2
            JOIN events e2 ON e2.id = c2.event_id
           WHERE e2.run_id = ? AND e2.type = 'gate' AND c2.item = 'gates.test'
           ORDER BY c2.id DESC
           LIMIT 1
        )
      ORDER BY c.id`,
    runId,
    runId,
  );
  if (rows.length === 0) return undefined;
  return rows.map((row) => ({
    item: String(row.item),
    ok: Number(row.ok) === 1,
    note: row.note === null || row.note === undefined ? null : String(row.note),
  }));
}

/** One pass of both verifiers under role `verifier`, which may change nothing. */
function oneRound(shared: VerifyShared, stepId: string): RoundFailure | undefined {
  const { options, context, frozenFiles, baseCommit } = shared;
  const { env, deps, log, reader, runId, ticket, worktree, writeScope } = options;
  const scope = openWriteScope({ context, runId }, writeScope);
  const outcome = scope.guard({ role: 'verifier', stepId, attempt: 1, cwd: worktree }, () => {
    const changedPaths = openWorktreeAt({ env, deps, log, reader, runId }, worktree).changedPaths({
      baseCommit,
      indexPath: scope.tempFile('verify.index'),
    });
    const planStarted = options.deps.toIso(options.deps.now());
    const conformance = store(
      shared,
      'plan_conformance',
      planConformance({ changedPaths, allowedPaths: options.allowedPaths, denyPaths: options.denyPaths, frozenPaths: frozenFiles.map((file) => file.path) }),
      planStarted,
    );
    const acStarted = options.deps.toIso(options.deps.now());
    const criteria = store(
      shared,
      'ac_check',
      acCheck({
        checks: options.checks,
        frozenFiles,
        presentFiles: presentFiles(worktree, options.checks),
        testRows: latestTestRows(reader, runId),
      }),
      acStarted,
    );
    return { conformance, criteria };
  });
  if (outcome.breach) {
    shared.run.transition('breach');
    throw new FactoryError({
      code: 'verify_breach',
      message: `The verifier step for ${ticket} stopped as breach.${refusalSuffix(reader, runId)}`,
      where: stepId,
      next: `Check the run with \`factory status ${ticket}\`.`,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.breach,
    });
  }
  return failureOf([outcome.result.conformance, outcome.result.criteria].filter((verified) => !verified.ok));
}

/** Every configured gate again, from lint, without moving the phase. The first failure is the round's failure. */
async function rerunGates({ run, options, gates, cwd }: VerifyShared): Promise<RoundFailure | undefined> {
  for (const gate of gates) {
    const result = await runGate({
      ...run.context,
      repo: run.repo,
      ticket: run.ticket,
      runId: run.runId,
      gate: gate.name,
      command: gate.command,
      cwd,
      timeoutMs: Math.min(GATE_TIMEOUT_MS, options.budget.remainingMs()),
      run: options.gateRun,
      reportPath: gate.name === 'test' ? (options.config.gates.test_report ?? undefined) : undefined,
    });
    if (!result.ok) {
      const name = `gates.${gate.name}`;
      return { name, reason: result.note, prompt: gatePrompt(name, result.note, result.output) };
    }
  }
  return undefined;
}

/** A test criterion cannot be checked when the merged config has no report path. */
function reportMissing(config: Config, checks: readonly AcCheck[]): boolean {
  return (config.gates.test_report === undefined || config.gates.test_report === null) && checks.some((check) => check.test !== undefined);
}

/**
 * Runs plan conformance and the acceptance-criterion check on the worktree, in `verifying`. A plan with a test
 * criterion and no `gates.test_report` stops at once. Otherwise a failed round goes back to the builder as
 * `verify-fix-1`, then `verify-fix-2`; the gates run again after each fix, in this phase. The third failure
 * leaves the run `needs_human` and throws `verify_failed`. Returns whether a fix step ran, so the caller can
 * save the diff again. On success the run is still in `verifying`.
 */
export async function runVerifying(run: Run, input: RunVerifyingInput): Promise<VerifyResult> {
  const options: RunVerifyingOptions = {
    ...run.context,
    repo: run.repo,
    ticket: run.ticket,
    runId: run.runId,
    config: input.config,
    worktree: input.worktree,
    model: input.model,
    runtime: input.runtime,
    writeScope: input.writeScope,
    budget: input.budget,
    gateRun: input.gateRun,
    allowedPaths: input.plan.allowedPaths,
    denyPaths: input.plan.denyPaths,
    checks: input.plan.checks,
  };
  const { ticket, worktree, writeScope, budget } = options;
  run.transition('verifying');
  const shared = sharedOf(run, options);

  function stopUnconfigured(): never {
    const next = `The repo config has no gates.test_report, so test acceptance criteria cannot be checked. Set gates.test_report to the JUnit report path, then factory resume ${ticket}.`;
    stop(run, 'needs_human', { next, worktreePath: worktree });
    throw new FactoryError({
      code: 'verify_failed',
      message: `The repo config for ${ticket} has no gates.test_report, so test acceptance criteria cannot be checked.`,
      where: 'gates.test_report',
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  if (reportMissing(options.config, options.checks)) stopUnconfigured();

  function stopFailed(failure: RoundFailure): never {
    const next = `Check ${failure.name} failed (${failure.reason}). The run is needs_human. Review and PR are not built yet.`;
    stop(run, 'needs_human', { next, worktreePath: worktree });
    throw new FactoryError({
      code: 'verify_failed',
      message: `Verifiers for ${ticket} failed on ${failure.name}: ${failure.reason}.`,
      where: failure.name,
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  async function oneFix(failure: RoundFailure): Promise<void> {
    const decision = run.enterLoop('verify_fail');
    if (!decision.allowed) stopFailed(failure);
    const step: StepSpec = {
      stepId: `verify-fix-${decision.count}`,
      role: 'builder',
      model: options.model,
      prompt: failure.prompt,
      readOnly: false,
    };
    const session = latestBuilderSession(run.context.reader, run.runId);
    if (session !== undefined) step.resumeSessionId = session;
    const outcome = await runSteps({
      ...run.context,
      runtime: options.runtime,
      runId: run.runId,
      phase: 'verifying',
      cwd: worktree,
      writeScope,
      budget,
      steps: [step],
    });
    if (outcome.status !== 'verifying') {
      throw new FactoryError({
        code: outcome.status === 'breach' ? 'verify_fix_breach' : 'verify_fix_stopped',
        message: `The verify fix step for ${ticket} stopped as ${outcome.status}.${refusalSuffix(run.context.reader, run.runId)}`,
        where: step.stepId,
        next: `Check the run with \`factory status ${ticket}\`.`,
        nextCommand: `factory status ${ticket}`,
        exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
      });
    }
  }

  let fixed = false;
  const first = oneRound(shared, 'verify-1');
  if (first === undefined) return { fixed };
  await oneFix(first);
  fixed = true;
  const second = (await rerunGates(shared)) ?? oneRound(shared, 'verify-2');
  if (second === undefined) return { fixed };
  await oneFix(second);
  const third = (await rerunGates(shared)) ?? oneRound(shared, 'verify-3');
  if (third === undefined) return { fixed };
  await oneFix(third);
  throw internal({
    code: 'internal_error',
    message: `Verifiers for ${ticket} ran past the third failure.`,
    where: 'verifying',
    next: `Check the run with \`factory status ${ticket}\`.`,
  });
}

/**
 * Every configured gate and then both verifiers, once, after a review fix. The phase does not change. Returns
 * the first failure, or undefined when everything passes.
 */
export async function recheckAfterFix(options: RecheckOptions): Promise<RoundFailure | undefined> {
  const run = sessionOf(options).getRun(options.runId);
  const shared = sharedOf(run, options);
  return (await rerunGates(shared)) ?? oneRound(shared, `review-verify-${options.round}`);
}
