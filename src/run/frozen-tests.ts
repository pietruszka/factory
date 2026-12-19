import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Budget } from '../cost/budget.js';
import { EVENT_PAYLOAD_SCHEMAS } from '../event-log/payloads.js';
import { FactoryError, refused } from '../platform/errors.js';
import { testsPrompt } from '../plan/builder-prompt.js';
import { testFile, type AcCheck, type PlanCriterion } from '../plan/contract.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { refusalSuffix, runSteps } from '../run-state/step-runner.js';
import { stop, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeConfig, WriteScopeOptions } from '../write-scope/types.js';

interface MappedCriterion {
  ac: number;
  path: string;
  ref: string;
}

interface TestGroup {
  path: string;
  criteria: MappedCriterion[];
}

interface FrozenFile {
  path: string;
  sha256: string;
}

interface FrozenTestsResult {
  paths: readonly string[];
  skipped: readonly string[];
}

interface RunFrozenTestsInput {
  cwd: string;
  model: string;
  planPath: string;
  pack: { path: string; criteria: readonly PlanCriterion[]; protectedGlobs: readonly string[] };
  acChecks: readonly AcCheck[];
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  budget: Budget;
}

const MISSING_NEXT =
  'A mapped acceptance test is missing from the worktree. Fix the plan or the missing file, then inspect the worktree.';

function groupTests(checks: readonly AcCheck[]): TestGroup[] {
  const groups: TestGroup[] = [];
  for (const check of checks) {
    const ref = check.test;
    const path = testFile(check);
    if (ref === undefined || path === undefined) continue;
    const mapped: MappedCriterion = { ac: check.ac, path, ref };
    const existing = groups.find((group) => group.path === path);
    if (existing === undefined) groups.push({ path, criteria: [mapped] });
    else existing.criteria.push(mapped);
  }
  return groups;
}

function isRegularFile(cwd: string, path: string): boolean {
  try {
    return lstatSync(join(cwd, path)).isFile();
  } catch {
    return false;
  }
}

function missingLabels(groups: readonly TestGroup[], cwd: string): string[] {
  const labels: string[] = [];
  for (const group of groups) {
    if (isRegularFile(cwd, group.path)) continue;
    for (const criterion of group.criteria) labels.push(`criterion ${criterion.ac} (${group.path})`);
  }
  return labels;
}

function stopMissing(run: Run, labels: readonly string[]): never {
  stop(run, 'needs_human', { next: MISSING_NEXT });
  throw new FactoryError({
    code: 'frozen_test_missing',
    message: `The write_tests step for ${run.ticket} did not leave a regular file for ${labels.join(', ')}.`,
    where: 'write_tests',
    next: MISSING_NEXT,
    nextCommand: `factory status ${run.ticket}`,
    exitCode: EXIT_CODES.needsAttention,
  });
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

function readRecord(path: string, ticket: string): readonly string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return invalidRecord(ticket);
  }
  const result = EVENT_PAYLOAD_SCHEMAS.frozen_tests.safeParse(parsed);
  if (!result.success) return invalidRecord(ticket);
  return result.data.files.map((file) => file.path);
}

/** True when this run already saved `frozen-tests.json`. A file left by an earlier run does not count. */
function thisRunFroze(run: Run): boolean {
  return (
    run.context.reader.query(
      `SELECT 1 AS ok FROM events WHERE run_id = ? AND type = 'frozen_tests' LIMIT 1`,
      run.runId,
    ).length > 0
  );
}

/** Runs `write_tests` when the plan has a `test` check, then writes `frozen-tests.json` once for this run. */
export async function runFrozenTests(run: Run, input: RunFrozenTestsInput): Promise<FrozenTestsResult> {
  const groups = groupTests(input.acChecks);
  if (groups.length === 0) return { paths: [], skipped: [] };

  const config: WriteScopeConfig = {
    ...input.writeScope.config,
    role_write_globs: { ...input.writeScope.config.role_write_globs, builder: groups.map((group) => group.path) },
  };
  const outcome = await runSteps({
    ...run.context,
    runtime: input.runtime,
    runId: run.runId,
    phase: 'building',
    cwd: input.cwd,
    writeScope: { ...input.writeScope, config },
    budget: input.budget,
    steps: [
      {
        stepId: 'write_tests',
        role: 'builder',
        model: input.model,
        prompt: testsPrompt({
          planPath: input.planPath,
          packPath: input.pack.path,
          tests: groups.flatMap((group) => group.criteria),
        }),
        readOnly: false,
      },
    ],
  });
  if (outcome.status !== 'building') {
    throw new FactoryError({
      code: outcome.status === 'breach' ? 'tests_breach' : 'tests_stopped',
      message: `The write_tests step for ${run.ticket} stopped as ${outcome.status}.${refusalSuffix(run.context.reader, run.runId)}`,
      where: 'write_tests',
      next: `Check the run with \`factory status ${run.ticket}\`.`,
      nextCommand: `factory status ${run.ticket}`,
      exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }

  const opened = openRunFolder(run.context.env, { repo: run.repo, ticket: run.ticket });
  opened.require();
  const path = opened.frozenTests.path;
  if (existsSync(path) && thisRunFroze(run)) return { paths: readRecord(path, run.ticket), skipped: outcome.skipped };
  const labels = missingLabels(groups, input.cwd);
  if (labels.length > 0) stopMissing(run, labels);

  const files: FrozenFile[] = [];
  for (const group of groups) {
    const bytes = readFileSync(join(input.cwd, group.path));
    files.push({ path: group.path, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  writeSecureFile(path, `${JSON.stringify({ files }, null, 2)}\n`);
  run.context.log.appendEvent({ run_id: run.runId, type: 'frozen_tests', status: 'ok', payload: { files } });
  return { paths: files.map((file) => file.path), skipped: outcome.skipped };
}
