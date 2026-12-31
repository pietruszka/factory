import { lstatSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { CheckRowInput } from '../event-log/schema.js';
import { inPart } from '../event-log/step-id.js';
import { judgeGate, type GateRunner } from '../gates/gate.js';
import { openGateSuite, type FailedGate, type GateSuite } from '../gates/suite.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import { testFile, type AcCheck } from '../plan/contract.js';
import type { UiPorts } from '../ports/ui-browser.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { readTicketSnapshot } from '../run-folder/intake.js';
import type { ApprovedPlan } from '../run-state/approved-plan.js';
import type { RunStateContext } from '../run-state/context.js';
import { planOfPart, type CurrentPart } from '../run-state/parts.js';
import { isCancelled } from '../run-state/transition.js';
import { stop, workName, type Run } from '../session/run.js';
import { sessionOf } from '../session/session.js';
import { LOCKFILES, lockfileCheck, type LockfileChange } from '../verify/lockfile.js';
import { compareWithMockup } from '../verify/mockup-compare.js';
import { withPort } from '../verify/port-lock.js';
import { captureUi } from '../verify/ui-capture.js';
import { acCheck, planConformance, reproCheck } from '../verify/verifier.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import { textAtCommit } from '../worktree/git.js';
import { openWorktreeAt } from '../worktree/handle.js';
import { openWriteScope } from '../write-scope/guard.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { stopStage } from './stage-stop.js';
import { runFixLoop } from './fix-loop.js';
import { openFrozenTests, type HashedFile } from './frozen-tests-handle.js';
import { greenRun } from './reproducing.js';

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
  ui: UiPorts;
  plan: Pick<ApprovedPlan, 'allowedPaths' | 'denyPaths' | 'checks' | 'parts' | 'repro'>;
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
  ui: UiPorts;
  plan: VerifyBase['plan'];
}

interface RecheckOptions extends VerifyBase {
  round: number;
}

/** The check that failed a round, and the prompt that sends it back to the builder. */
interface RoundFailure {
  name: string;
  reason: string;
  prompt: string;
}

interface VerifierRow {
  item: string;
  ok: boolean;
  note?: string;
}

interface Verified {
  verifier: 'plan_conformance' | 'ac_check' | 'repro' | 'lockfile' | 'mockup';
  rows: readonly VerifierRow[];
  ok: boolean;
  /** Command output for the builder, when the check ran a command. */
  output?: string;
}

/** What the round helpers share: the caller's options and what was read once from the run. */
interface VerifyShared {
  run: Run;
  options: VerifyBase;
  context: RunStateContext;
  suite: GateSuite;
  frozenFiles: readonly HashedFile[];
  baseCommit: string;
}

const FIX_LINE = 'Fix the failure. Change only allowed paths. Do not edit a frozen test.';

function section(verified: Verified): string {
  const lines = verified.rows.length === 0 ? ['inspected_nothing'] : verified.rows.filter((row) => !row.ok).map((row) => `${row.item}: ${row.note ?? 'failed'}`);
  const output = verified.output === undefined || verified.output === '' ? [] : ['Output:', verified.output];
  return [`Verifier ${verified.verifier} failed.`, ...lines, ...output].join('\n');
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

function roundOf(suite: GateSuite, failed: FailedGate | undefined): RoundFailure | undefined {
  if (failed === undefined) return undefined;
  return { name: `gates.${failed.name}`, reason: failed.note, prompt: suite.fixPrompt(failed) };
}

function sharedOf(run: Run, options: VerifyBase): VerifyShared {
  return {
    run,
    options,
    context: run.context,
    suite: openGateSuite(run, {
      config: options.config,
      worktree: options.worktree,
      budget: options.budget,
      gateRun: options.gateRun,
    }),
    frozenFiles: openFrozenTests(run).hashes(),
    baseCommit: run.part()?.base_commit ?? run.baseCommit(),
  };
}

/** Whether the check of the whole plan has failed in the last part: the mockup, or a criterion of an earlier part. */
function wholePlanFailed({ options }: VerifyShared, part: CurrentPart, own: readonly AcCheck[]): boolean {
  const items = own.map(({ ac }) => `ac-${ac}`);
  return options.reader
    .query("SELECT c.gate, c.item FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? AND e.id > ? AND e.type = 'verifier' AND c.ok = 0", options.runId, part.id)
    .some(({ gate, item }) => gate === 'mockup' || (gate === 'ac_check' && !items.includes(String(item))));
}

interface VerifyScope {
  plan: VerifyBase['plan'];
  /** The last part, or a plan with one part. */
  whole: boolean;
  /** The check of the whole plan failed, so the fix may be in any path of the plan. */
  widened: boolean;
}

/**
 * What the verifiers hold the work against. A plan part has its own paths and criteria. The last one also answers for the
 * whole plan: every criterion and the mockup. Once that has failed, the fix may be in any path of the plan.
 */
function scopeOf(shared: VerifyShared): VerifyScope {
  const { plan } = shared.options;
  const part = shared.run.part();
  if (part === undefined) return { plan, whole: true, widened: false };
  const own = planOfPart(plan, part);
  if (part.part < part.total) return { plan: own, whole: false, widened: false };
  const widened = wholePlanFailed(shared, part, own.checks);
  return { plan: { ...plan, allowedPaths: widened ? plan.allowedPaths : own.allowedPaths }, whole: true, widened };
}

function store(
  { options }: VerifyShared,
  verifier: Verified['verifier'],
  rows: readonly VerifierRow[],
  startedAt: string,
  details: { screenshot?: string; vision?: 'run' | 'not run' } = {},
): Verified {
  const { deps, log, runId } = options;
  const judgement = judgeGate(rows);
  const { id } = log.appendEvent({
    run_id: runId,
    type: 'verifier',
    started_at: startedAt,
    ended_at: deps.toIso(deps.now()),
    status: judgement.ok ? 'ok' : 'failed',
    payload: { verifier, status: judgement.status, ...details },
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

/** Flow H: the changed lockfiles against the packages the ticket and the plan name. */
function lockfileRows({ options, baseCommit }: VerifyShared, changedPaths: readonly string[]): VerifierRow[] {
  const { env, repo, ticket, runId, worktree } = options;
  const files = changedPaths.flatMap((path): LockfileChange[] => {
    if (!LOCKFILES.includes(basename(path))) return [];
    const full = join(worktree, path);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    const now = stat === undefined ? undefined : stat.isFile() ? readFileSync(full, 'utf8') : null;
    return [{ path, base: textAtCommit(env, worktree, baseCommit, path), now }];
  });
  const snapshot = readTicketSnapshot({ env, repo, ticket, runId })?.ticket;
  return lockfileCheck({
    files,
    ticket: [snapshot?.summary, snapshot?.description, snapshot?.acceptanceCriteria].join('\n'),
    plan: readFileSync(openRunFolder(env, { repo, ticket }).run(runId).plan.path, 'utf8'),
  });
}

/** What the mockup check of one round found, stored with the other verifiers. */
interface MockupRound {
  startedAt: string;
  rows: VerifierRow[];
  screenshot: string;
  vision: 'run' | 'not run';
  /** The evidence files, for the builder. */
  output: string;
}

/**
 * For a run with an approved mockup: a screenshot of the worktree's UI at the mockup's size, compared with the
 * mockup. Both images, the overlay and the regions go to the run folder's `verify/`. Undefined when the run has no
 * mockup. A screenshot that cannot be taken or read stops the run `needs_human`: the builder cannot fix a taken
 * port or a missing config.
 */
async function checkMockup({ run, options }: VerifyShared, stepId: string): Promise<MockupRound | undefined> {
  const { env, deps, log, repo, ticket, runId, config, worktree, budget, ui: ports } = options;
  const { ui } = config;
  const mockup = readTicketSnapshot({ env, repo, ticket, runId })?.mockup;
  if (mockup === undefined) return undefined;
  const stopped = (where: string, message: string): FactoryError => {
    const next = `${message} Fix it, then factory resume ${ticket}.`;
    // A `factory kill` or `factory abandon` during the capture has already ended the run.
    if (!isCancelled(run.status())) stop(run, 'needs_human', { next, worktreePath: worktree });
    return new FactoryError({
      code: 'verify_failed',
      message: `The UI of ${ticket} was not captured: ${message}`,
      where,
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  };
  if (ui === undefined) {
    throw stopped('ui', 'The run has a mockup and the repo config has no ui.dev_server, ui.url, ui.port and ui.viewports.');
  }
  const startedAt = deps.toIso(deps.now());
  const folder = openRunFolder(env, { repo, ticket }).run(runId);
  const file = (name: string): string => join(folder.verify.dir, name);
  const screenshot = `ui-${stepId}.png`;
  const path = file(screenshot);
  // Inside the lock only, so that a stop while it waits for the port keeps its own error.
  await withPort(run, { port: ui.port, budget, step: stepId, code: 'verify' }, async () => {
    try {
      await captureUi({
        deps,
        log,
        runId,
        stepId,
        ui,
        cwd: join(worktree, config.gates_cwd),
        size: { width: mockup.width, height: mockup.height },
        path,
        ports,
      });
    } catch (error) {
      if (error instanceof FactoryError) throw stopped('ui', error.message);
      throw error;
    }
  });
  const mockupPng = readFileSync(folder.mockup.path);
  let compared: Awaited<ReturnType<typeof compareWithMockup>>;
  try {
    compared = await compareWithMockup(mockupPng, readFileSync(path), ports.judge);
  } catch (error) {
    throw stopped('mockup', `The screenshot could not be compared with the mockup: ${error instanceof Error ? error.message : String(error)}.`);
  }
  const { overlay, ...result } = compared;
  const [copy, diff, regions] = [file('mockup.png'), file(`diff-${stepId}.png`), file(`regions-${stepId}.json`)];
  writeSecureFile(copy, mockupPng);
  writeSecureFile(diff, overlay);
  writeSecureFile(regions, `${JSON.stringify(result, null, 2)}\n`);
  return {
    startedAt,
    rows: result.regions.map(({ region, ok, note }) => (note === undefined ? { item: region, ok } : { item: region, ok, note })),
    screenshot: `verify/${screenshot}`,
    vision: result.vision,
    output: [`Approved mockup: ${copy}`, `Screenshot of the UI: ${path}`, `Differing pixels in red: ${diff}`, `Regions: ${regions}`].join('\n'),
  };
}

/** One pass of the verifiers under role `verifier`, which may change nothing. The mockup check waits for the last plan part. */
async function oneRound(shared: VerifyShared, stepId: string): Promise<RoundFailure | undefined> {
  const { options, context, frozenFiles, baseCommit } = shared;
  const { plan, whole } = scopeOf(shared);
  const repro = plan.repro?.test;
  const reproFile = repro === undefined ? undefined : testFile({ ac: 0, test: repro });
  const reproStarted = options.deps.toIso(options.deps.now());
  // Outside the guard, like a gate: the user's test command may write a report or a cache.
  const green = repro === undefined ? undefined : await greenRun(shared.run, options, repro);
  // Before the guard too, so plan conformance sees anything the dev server wrote.
  const mockup = whole ? await checkMockup(shared, stepId) : undefined;
  const { env, deps, log, reader, runId, worktree, writeScope } = options;
  const scope = openWriteScope({ context, runId }, writeScope);
  const outcome = scope.guard({ role: 'verifier', stepId, attempt: 1, cwd: worktree }, () => {
    const verified = codeChecks();
    if (mockup === undefined) return verified;
    const { rows, startedAt, screenshot, vision, output } = mockup;
    return [...verified, { ...store(shared, 'mockup', rows, startedAt, { screenshot, vision }), output }];
  });

  function codeChecks(): Verified[] {
    const changedPaths = openWorktreeAt({ env, deps, log, reader, runId }, worktree).changedPaths({
      baseCommit,
      tempDir: writeScope.tempDir,
    });
    const planStarted = options.deps.toIso(options.deps.now());
    const conformance = store(
      shared,
      'plan_conformance',
      planConformance({ changedPaths, allowedPaths: plan.allowedPaths, denyPaths: plan.denyPaths, frozenPaths: frozenFiles.map((file) => file.path) }),
      planStarted,
    );
    const presentFiles = openFrozenTests(shared.run).presentHashes(
      worktree,
      [...plan.checks.map(testFile), reproFile].filter((path) => path !== undefined),
    );
    const acStarted = options.deps.toIso(options.deps.now());
    const criteria = store(
      shared,
      'ac_check',
      acCheck({
        checks: plan.checks,
        frozenFiles: shared.run.flow === 'H' ? undefined : frozenFiles,
        presentFiles,
        testRows: shared.suite.latestTestRows(),
      }),
      acStarted,
    );
    if (shared.run.flow === 'H') {
      const lockStarted = options.deps.toIso(options.deps.now());
      return [conformance, criteria, store(shared, 'lockfile', lockfileRows(shared, changedPaths), lockStarted)];
    }
    if (green === undefined || reproFile === undefined) return [conformance, criteria];
    const rows = reproCheck({
      path: reproFile,
      frozen: frozenFiles.find((file) => file.path === reproFile && file.kind === 'repro')?.sha256,
      present: presentFiles.find((file) => file.path === reproFile)?.sha256,
      green,
    });
    const stored = store(shared, 'repro', rows, reproStarted);
    return [conformance, criteria, green.ok ? stored : { ...stored, output: green.output }];
  }
  if (outcome.breach) {
    shared.run.transition('breach');
    stopStage(shared.run, 'breach', { code: 'verify', name: 'verifier', where: stepId });
  }
  const failure = failureOf(outcome.result.filter((verified) => !verified.ok));
  if (failure === undefined || !scopeOf(shared).widened) return failure;
  return { ...failure, prompt: `${failure.prompt}\nThis is the check of the whole plan, so for this fix the allowed paths are: ${options.plan.allowedPaths.join(', ')}.` };
}

/**
 * Runs plan conformance and the acceptance-criterion check on the worktree, in `verifying`, and on flow E the check
 * that the reproduction test is unchanged and passes. A plan with a test
 * criterion and no `gates.test_report` stops at once. Otherwise a failed round goes back to the builder as
 * `verify-fix-<n>` (`runFixLoop`); the gates run again after each fix, in this phase. A failure past the limit
 * leaves the run `needs_human` and throws `verify_failed`. On success the run is still in `verifying`.
 */
export async function runVerifying(run: Run, input: RunVerifyingInput): Promise<void> {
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
    ui: input.ui,
    plan: input.plan,
  };
  const { ticket, worktree } = options;
  run.transition('verifying');
  const shared = sharedOf(run, options);

  function stopUnconfigured(key: string, unchecked: string, value: string): never {
    const next = `The repo config has no ${key}, so ${unchecked} cannot be checked. Set ${key} to ${value}, then factory resume ${ticket}.`;
    stop(run, 'needs_human', { next, worktreePath: worktree });
    throw new FactoryError({
      code: 'verify_failed',
      message: `The repo config for ${ticket} has no ${key}, so ${unchecked} cannot be checked.`,
      where: key,
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  if (shared.suite.isTestReportMissing(input.plan.checks)) stopUnconfigured('gates.test_report', 'test acceptance criteria', 'the JUnit report path');
  if (input.plan.repro !== undefined && (options.config.gates.test_one ?? null) === null) {
    stopUnconfigured('gates.test_one', 'the reproduction test', 'the command that runs one test');
  }

  function stopFailed(failure: RoundFailure): never {
    const next = `Check ${failure.name} failed (${failure.reason}). The run is needs_human. Review and PR are not built yet.`;
    stop(run, 'needs_human', { next, worktreePath: worktree });
    throw new FactoryError({
      code: 'verify_failed',
      message: `Verifiers for ${workName(run)} failed on ${failure.name}: ${failure.reason}.`,
      where: failure.name,
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  await runFixLoop(run, {
    ...input,
    phase: 'verifying',
    kind: 'verify_fail',
    step: 'verify-fix',
    check: async (round) =>
      (round === 1 ? undefined : roundOf(shared.suite, await shared.suite.runAll())) ?? oneRound(shared, inPart(`verify-${round}`, run.part())),
    prompt: (failure) => failure.prompt,
    stopFailed,
  });
}

/**
 * Every configured gate and then both verifiers, once, after a review fix. The phase does not change. Returns
 * the first failure, or undefined when everything passes.
 */
export async function recheckAfterFix(options: RecheckOptions): Promise<RoundFailure | undefined> {
  const run = sessionOf(options).getRun(options.runId);
  const shared = sharedOf(run, options);
  return roundOf(shared.suite, await shared.suite.runAll()) ?? oneRound(shared, inPart(`review-verify-${options.round}`, run.part()));
}
