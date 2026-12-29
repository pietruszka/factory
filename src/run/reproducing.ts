import { join, relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Config } from '../config/schema.js';
import type { Budget } from '../cost/budget.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
import { runRecorded, type GateRunner } from '../gates/gate.js';
import { GATE_TIMEOUT_MS } from '../gates/suite.js';
import { FactoryError } from '../platform/errors.js';
import { parseTestRef } from '../platform/test-ref.js';
import { reproPrompt } from '../plan/builder-prompt.js';
import { testFile, type AcCheck, type PlanEvidence, type PlanRepro } from '../plan/contract.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { abandonThenPlan } from '../run-state/pre-approval-next.js';
import { runSteps, type RunStepsOutcome } from '../run-state/step-runner.js';
import { stop, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { openFrozenTests } from './frozen-tests-handle.js';

interface RunReproducingInput {
  config: Config;
  worktree: string;
  model: string;
  planPath: string;
  packPath: string;
  repro: PlanRepro;
  evidence: PlanEvidence | undefined;
  checks: readonly AcCheck[];
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  budget: Budget;
  gateRun: GateRunner;
}

type Attempt = EventPayload<'repro'>;

const STEP = 'write_repro';
const OUTPUT_TAIL = 8000;

const shellQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `gates.test_one` with both placeholders filled. The name is model-written, and test runners read it as a pattern.
 * They join describe titles with a space, so a ` > ` in the name also matches one space.
 */
export function testOneCommand(template: string, file: string, name: string): string {
  return template.replace(/\{(file|name)\}/g, (_, key) => shellQuote(key === 'file' ? file : escapeRegex(name).replaceAll(' > ', ' (?:> )?')));
}

/**
 * Whether the output marks the named test as failed. A file that cannot be loaded is marked without a test name.
 * shortcut: reads the failure marks of vitest, jest, mocha and TAP only, read a JUnit report when another runner is needed.
 */
export function namesFailedTest(output: string, name: string): boolean {
  const leaf = escapeRegex(name.split(' > ').at(-1)?.trim() ?? name);
  // A duration or a retry note may follow the name. Any other suffix is a different test.
  const suffix = '(?:\\s+(?:[\\d.]+\\s?m?s|\\([\\d.]+\\s?m?s\\)|\\([^()]*\\b(?:retry|initial run)\\b[^()]*\\)))*';
  const line = new RegExp(`^\\s*(?:×|✕|✗|✖|●|FAIL\\b|not ok\\b|\\d+\\))(?:.*\\s[>›-])?\\s*${leaf}${suffix}\\s*$`, 'm');
  return line.test(stripVTControlCharacters(output));
}

const folderOf = (run: Run): string => openRunFolder(run.context.env, run).run(run.runId).path;

function attemptsOf(run: Run): Attempt[] {
  return run.context.reader
    .query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'repro' ORDER BY id", run.runId)
    .map((row) => readPayload(row, 'repro'));
}

function doneWrites(run: Run): number {
  return Number(
    run.context.reader.query("SELECT COUNT(*) AS n FROM steps WHERE run_id = ? AND step = ? AND status = 'done'", run.runId, STEP)[0]?.n,
  );
}

/** The confirmed reproduction of this run: the test and the file with its failing output. */
export function failingRepro(run: Run): { test: string; path: string } | undefined {
  const last = attemptsOf(run).at(-1);
  return last?.ok === true ? { test: last.test, path: join(folderOf(run), last.path) } : undefined;
}

interface TestOneInput {
  config: Config;
  worktree: string;
  budget: Budget;
  gateRun: GateRunner;
}

type Ran = Awaited<ReturnType<GateRunner>> & { command: string };

const cwdOf = (input: TestOneInput): string => join(input.worktree, input.config.gates_cwd);

async function exec(run: Run, input: TestOneInput, command: string): Promise<Ran> {
  const timeoutMs = Math.min(GATE_TIMEOUT_MS, input.budget.remainingMs());
  const recorded = { context: run.context, runId: run.runId, step: 'repro', run: input.gateRun };
  return { command, ...(await runRecorded(recorded, command, { cwd: cwdOf(input), timeoutMs })) };
}

function execTestOne(run: Run, input: TestOneInput, testOne: string, ref: string): Promise<Ran> {
  const { file, name } = parseTestRef(ref);
  return exec(run, input, testOneCommand(testOne, relative(cwdOf(input), join(input.worktree, file)), name));
}

/** Writes one command, its exit code, the result and the end of its output. Returns that redacted output. */
function saveRan(run: Run, path: string, ran: Ran, result: string): string {
  const text = [`command: ${ran.command}`, `exit code: ${ran.exitCode ?? 'none'}`, `result: ${result}`, '', ''].join('\n');
  // Redacted before the cut, so a secret on the boundary is not left in half.
  const secrets = collectSecretValues(run.context.env);
  const output = redactText(ran.output, secrets).slice(-OUTPUT_TAIL);
  writeSecureFile(join(folderOf(run), path), `${redactText(text, secrets)}${output}`);
  return output;
}

/** Typechecks, then runs the one test. Only the named test failing is a reproduction. */
async function redRun(run: Run, input: RunReproducingInput, testOne: string, n: number): Promise<Attempt> {
  let last = await exec(run, input, input.config.gates.typecheck);
  let ok = false;
  let result = 'the typecheck gate failed';
  if (!last.timedOut && last.exitCode === 0) {
    last = await execTestOne(run, input, testOne, input.repro.test);
    if (last.exitCode === 0) result = 'the test did not fail';
    else {
      ok = last.exitCode !== null && !last.timedOut && namesFailedTest(last.output, parseTestRef(input.repro.test).name);
      result = ok ? 'the named test failed' : 'the command failed, but its output does not show the named test failing';
    }
  }
  if (last.timedOut) result = 'the command timed out';

  const path = `evidence/repro/attempt-${n}.txt`;
  saveRan(run, path, last, result);
  const attempt: Attempt = { attempt: n, ok, exit_code: last.exitCode, test: input.repro.test, result, path };
  run.context.log.appendEvent({ run_id: run.runId, step: STEP, type: 'repro', status: ok ? 'ok' : 'failed', payload: attempt });
  return attempt;
}

/** Runs the reproduction test on the changed tree. Green is exit 0. The output goes to `evidence/repro/verify-<n>.txt`. */
export async function greenRun(run: Run, input: TestOneInput, ref: string): Promise<{ ok: boolean; note: string; output: string }> {
  const testOne = input.config.gates.test_one;
  if (testOne === undefined || testOne === null) return { ok: false, note: 'gates.test_one is not set', output: '' };
  const n = 1 + Number(
    run.context.reader.query("SELECT COUNT(*) AS n FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? AND c.item = 'repro-green'", run.runId)[0]?.n,
  );
  const ran = await execTestOne(run, input, testOne, ref);
  const ok = ran.exitCode === 0 && !ran.timedOut;
  const note = ran.timedOut ? 'the command timed out' : `exit ${ran.exitCode ?? 'none'}`;
  return { ok, note, output: saveRan(run, `evidence/repro/verify-${n}.txt`, ran, ok ? 'the test passed' : 'the test did not pass') };
}

function stopHere(run: Run, options: { status: 'needs_human' | 'cannot_reproduce'; code: string; message: string; where: string; next: string; worktreePath: string }): never {
  stop(run, options.status, { next: options.next, worktreePath: options.worktreePath });
  throw new FactoryError({
    code: options.code,
    message: options.message,
    where: options.where,
    next: options.next,
    nextCommand: `factory status ${run.ticket}`,
    exitCode: EXIT_CODES.needsAttention,
  });
}

/**
 * Proves the bug of an approved flow E plan. `write_repro` writes the planned test, then code runs it on the
 * unchanged source. The run has `1 + caps.E.fix_loops` attempts in total, also across resumes; after the last one it
 * stops `cannot_reproduce`. A confirmed attempt is never repeated, and a test that was written but not yet run is run
 * without a second write. The confirmed test is frozen at once. Returns the stop of `write_repro` itself, or undefined when the bug is confirmed.
 */
export async function runReproducing(run: Run, input: RunReproducingInput): Promise<RunStepsOutcome | undefined> {
  const testOne = input.config.gates.test_one;
  const { file } = parseTestRef(input.repro.test);
  const confirmed = (): undefined => {
    openFrozenTests(run).freezeRepro(input.worktree, file);
  };
  if (attemptsOf(run).at(-1)?.ok === true) return confirmed();
  if (run.status() === 'awaiting_approval') run.transition('reproducing');
  if (testOne === undefined || testOne === null) {
    stopHere(run, {
      status: 'needs_human',
      code: 'test_one_missing',
      message: `The repo config for ${run.ticket} has no gates.test_one, so the reproduction test cannot be run on its own.`,
      where: 'gates.test_one',
      next: `Set gates.test_one to the command that runs one test, for example "vitest run {file} -t {name}", then factory resume ${run.ticket}.`,
      worktreePath: input.worktree,
    });
  }

  const max = 1 + input.config.caps.E.fix_loops;
  for (let attempts = attemptsOf(run); attempts.length < max; attempts = attemptsOf(run)) {
    if (doneWrites(run) <= attempts.length) {
      const previous = attempts.at(-1);
      const outcome = await runSteps({
        run,
        runtime: input.runtime,
        phase: 'reproducing',
        cwd: input.worktree,
        writeScope: {
          ...input.writeScope,
          config: { ...input.writeScope.config, role_write_globs: { ...input.writeScope.config.role_write_globs, builder: [file] } },
        },
        budget: input.budget,
        rerun: [STEP],
        steps: [
          {
            stepId: STEP,
            role: 'builder',
            model: input.model,
            prompt: reproPrompt({
              planPath: input.planPath,
              packPath: input.packPath,
              repro: input.repro,
              file,
              evidence: input.evidence,
              others: input.checks.flatMap((check) =>
                check.test !== undefined && check.test !== input.repro.test && testFile(check) === file ? [{ ac: check.ac, ref: check.test }] : [],
              ),
              previous: previous && { result: previous.result, path: join(folderOf(run), previous.path) },
            }),
            readOnly: false,
          },
        ],
      });
      if (outcome.status !== 'reproducing') return outcome;
    }
    if ((await redRun(run, input, testOne, attempts.length + 1)).ok) return confirmed();
  }

  // The last test run can use up the minutes. That stop is a cap, not a bug that could not be reproduced.
  const capped = input.budget.enforce();
  if (capped !== undefined) return { status: capped, ran: [], skipped: [] };
  stopHere(run, {
    status: 'cannot_reproduce',
    code: 'cannot_reproduce',
    message: `The bug in ${run.ticket} was not reproduced in ${max} attempts. The last one: ${attemptsOf(run).at(-1)?.result}.`,
    where: 'reproducing',
    next: `Add more information to ${run.ticket}: the exact steps, the data and the expected result. ${abandonThenPlan(run.ticket).next}`,
    worktreePath: input.worktree,
  });
}
