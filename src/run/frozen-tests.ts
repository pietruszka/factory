import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { CostOptions } from '../cost/types.js';
import { EVENT_PAYLOAD_SCHEMAS } from '../event-log/payloads.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import { testsPrompt } from '../plan/builder-prompt.js';
import { existingRunFolder, writeSecureFile } from '../run-folder/files.js';
import { runSteps } from '../run-state/step-runner.js';
import { transition } from '../run-state/transition.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeConfig, WriteScopeOptions } from '../write-scope/types.js';

interface PlanCheck {
  ac: number;
  test?: string;
  manual?: string;
}

interface MappedCriterion {
  ac: number;
  path: string;
  ref: string;
}

interface TestGroup {
  path: string;
  criteria: MappedCriterion[];
  usable: boolean;
}

interface FrozenFile {
  path: string;
  sha256: string;
}

interface FrozenTestsResult {
  paths: readonly string[];
  skipped: readonly string[];
}

interface RunFrozenTestsOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
  cwd: string;
  model: string;
  planPath: string;
  packPath: string;
  acChecks: readonly PlanCheck[];
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  cost: CostOptions;
}

const MISSING_NEXT =
  'A mapped acceptance test is missing from the worktree. Fix the plan or the missing file, then inspect the worktree.';

function isUsablePath(path: string): boolean {
  if (isAbsolute(path) || path.endsWith('/')) return false;
  return !path.split('/').some((segment) => segment === '..' || segment.includes('*') || segment.includes('?'));
}

function groupTests(checks: readonly PlanCheck[]): TestGroup[] {
  const groups: TestGroup[] = [];
  for (const check of checks) {
    if (check.test === undefined) continue;
    const splitAt = check.test.indexOf('::');
    const path = splitAt < 0 ? check.test : check.test.slice(0, splitAt);
    const mapped: MappedCriterion = { ac: check.ac, path, ref: check.test };
    const existing = groups.find((group) => group.path === path);
    if (existing === undefined) groups.push({ path, criteria: [mapped], usable: isUsablePath(path) });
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
    if (group.usable && isRegularFile(cwd, group.path)) continue;
    for (const criterion of group.criteria) labels.push(`criterion ${criterion.ac} (${group.path})`);
  }
  return labels;
}

function stopMissing(options: RunFrozenTestsOptions, labels: readonly string[]): never {
  transition(options, options.runId, 'needs_human');
  options.log.appendEvent({ run_id: options.runId, type: 'run_stop', status: 'needs_human', payload: { next: MISSING_NEXT } });
  throw new FactoryError({
    code: 'frozen_test_missing',
    message: `The write_tests step for ${options.ticket} did not leave a regular file for ${labels.join(', ')}.`,
    where: 'write_tests',
    next: MISSING_NEXT,
    nextCommand: `factory status ${options.ticket}`,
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

/** Runs `write_tests` when the plan has a `test` check, then writes `frozen-tests.json` once. */
export async function runFrozenTests(options: RunFrozenTestsOptions): Promise<FrozenTestsResult> {
  const groups = groupTests(options.acChecks);
  if (groups.length === 0) return { paths: [], skipped: [] };
  const usable: string[] = [];
  for (const group of groups) if (group.usable) usable.push(group.path);
  // shortcut: an empty builder list keeps the default **; start the step when an empty role_write_globs entry replaces the default.
  if (usable.length === 0) stopMissing(options, missingLabels(groups, options.cwd));

  const config: WriteScopeConfig = {
    ...options.writeScope.config,
    role_write_globs: { ...options.writeScope.config.role_write_globs, builder: usable },
  };
  const outcome = await runSteps({
    env: options.env,
    deps: options.deps,
    log: options.log,
    reader: options.reader,
    runtime: options.runtime,
    runId: options.runId,
    phase: 'building',
    cwd: options.cwd,
    writeScope: { ...options.writeScope, config },
    cost: options.cost,
    steps: [
      {
        stepId: 'write_tests',
        role: 'builder',
        model: options.model,
        prompt: testsPrompt({
          planPath: options.planPath,
          packPath: options.packPath,
          tests: groups.flatMap((group) => group.criteria),
        }),
        readOnly: false,
      },
    ],
  });
  if (outcome.status !== 'building') {
    throw new FactoryError({
      code: outcome.status === 'breach' ? 'tests_breach' : 'tests_stopped',
      message: `The write_tests step for ${options.ticket} stopped as ${outcome.status}.`,
      where: 'write_tests',
      next: `Check the run with \`factory status ${options.ticket}\`.`,
      nextCommand: `factory status ${options.ticket}`,
      exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }

  const path = join(existingRunFolder(options.env, options.repo, options.ticket), 'frozen-tests.json');
  if (existsSync(path)) return { paths: readRecord(path, options.ticket), skipped: outcome.skipped };
  const labels = missingLabels(groups, options.cwd);
  if (labels.length > 0) stopMissing(options, labels);

  const files: FrozenFile[] = [];
  for (const group of groups) {
    const bytes = readFileSync(join(options.cwd, group.path));
    files.push({ path: group.path, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  writeSecureFile(path, `${JSON.stringify({ files }, null, 2)}\n`);
  options.log.appendEvent({ run_id: options.runId, type: 'frozen_tests', status: 'ok', payload: { files } });
  return { paths: files.map((file) => file.path), skipped: outcome.skipped };
}
