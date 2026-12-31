import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import { EXIT_CODES } from '../cli/exit-codes.js';
import type { Budget } from '../cost/budget.js';
import { inPart } from '../event-log/step-id.js';
import { FactoryError } from '../platform/errors.js';
import { testsPrompt } from '../plan/builder-prompt.js';
import { testFile, type AcCheck, type PlanCriterion } from '../plan/contract.js';
import { runSteps } from '../run-state/step-runner.js';
import { stop, workName, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeConfig, WriteScopeOptions } from '../write-scope/types.js';
import { openFrozenTests } from './frozen-tests-handle.js';
import { stopStage } from './stage-stop.js';

interface MappedCriterion {
  ac: number;
  path: string;
  ref: string;
}

interface TestGroup {
  path: string;
  criteria: MappedCriterion[];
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
  /** Those of the current plan part, when there are several. */
  acChecks: readonly AcCheck[];
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  budget: Budget;
  /** Step ids the person asked to run again. With `write_tests` in it, the files are written and frozen again. */
  rerun?: readonly string[] | undefined;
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
    message: `The write_tests step for ${workName(run)} did not leave a regular file for ${labels.join(', ')}.`,
    where: 'write_tests',
    next: MISSING_NEXT,
    nextCommand: `factory status ${run.ticket}`,
    exitCode: EXIT_CODES.needsAttention,
  });
}

/**
 * Runs `write_tests` when the plan has a `test` check, then freezes those files in `frozen-tests.json`. A reproduction
 * test that is already frozen is left out: `write_repro` wrote that file. Flow H writes and freezes nothing: its mapped
 * tests are already in the repo. A done `write_tests` runs again, and replaces the saved hashes, only when `rerun` names it.
 */
export async function runFrozenTests(run: Run, input: RunFrozenTestsInput): Promise<FrozenTestsResult> {
  if (run.flow === 'H') return { paths: [], skipped: [] };
  const frozen = openFrozenTests(run);
  const repro = frozen.reproPath();
  const groups = groupTests(input.acChecks).filter((group) => group.path !== repro);
  if (groups.length === 0) return { paths: frozen.paths(), skipped: [] };

  const stepId = inPart('write_tests', run.part());
  // Before the step, so a rerun that stops halfway is frozen by the resume that finishes it.
  if (input.rerun?.includes(stepId)) frozen.thaw(input.acChecks);
  const config: WriteScopeConfig = {
    ...input.writeScope.config,
    role_write_globs: { ...input.writeScope.config.role_write_globs, builder: groups.map((group) => group.path) },
  };
  const outcome = await runSteps({
    run,
    runtime: input.runtime,
    phase: 'building',
    cwd: input.cwd,
    writeScope: { ...input.writeScope, config },
    budget: input.budget,
    rerun: input.rerun,
    steps: [
      {
        stepId,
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
    stopStage(run, outcome.status, { code: 'tests', name: 'write_tests', where: stepId });
  }

  const known = frozen.paths();
  if (groups.every((group) => known.includes(group.path))) return { paths: known, skipped: outcome.skipped };
  const labels = missingLabels(groups, input.cwd);
  if (labels.length > 0) stopMissing(run, labels);
  return { paths: frozen.freeze(input.cwd, input.acChecks), skipped: outcome.skipped };
}
