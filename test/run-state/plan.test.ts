import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { openBudget } from '../../src/cost/budget.js';
import { runPlan } from '../../src/run-state/plan.js';
import { createWorktree } from '../../src/worktree/create.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';
import { scopeConfig } from '../support/write-scope.js';

afterEach(cleanupRunStateTest);

const APP_TS = 'export const app = 1;\n';
const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/example.test.ts::example criterion"\n  - ac: 2\n    test: "test/example.test.ts::another criterion"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';

function arrangePlan(scenario: string, onStart?: (paths: { worktree: string; tempDir: string }) => void) {
  const state = runStateFixture();
  createWorktree(state.fx.options());
  state.arrange('routing');
  const tempDir = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const worker = state.scenarioRuntime(scenario, () => onStart?.({ worktree: state.worktree, tempDir }));
  return { state, worker, tempDir };
}

async function runArrangedPlan(scenario: string) {
  return runArranged(arrangePlan(scenario));
}

async function runArranged(arranged: ReturnType<typeof arrangePlan>) {
  const result = await runPlan(arranged.state.run, {
    runtime: arranged.worker.runtime,
    worktree: arranged.state.worktree,
    model: 'test-model',
    writeScope: { config: scopeConfig(), tempDir: arranged.tempDir },
    packPath: 'context/pack.json',
    criteria: [{ ac: 1, text: 'Example criteria' }],
    protectedGlobs: [],
    riskTiers: {},
    budget: openBudget(arranged.state.run, { rateTable: {}, minutes: 30, expectedUsage: [] }),
  });
  return { ...arranged, result };
}

describe('runPlan writes the plan and stops for approval', () => {
  test('the plan step writes only plan.md and waits for approval', async () => {
    const { state, worker, result } = await runArrangedPlan('plan-only');

    expect(result).toEqual({
      status: 'awaiting_approval',
      next: 'Approve the plan with factory approve FE-123.',
      nextCommand: 'factory approve FE-123',
      parts: 1,
    });
    expect(state.status()).toBe('awaiting_approval');
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), 'utf8')).toBe(PLAN_BODY);
    expect(existsSync(join(state.worktree, 'plan.md'))).toBe(false);
    expect(readFileSync(join(state.worktree, 'src/app.ts'), 'utf8')).toBe(APP_TS);
    expect(worker.requests).toHaveLength(1);
    expect(worker.requests[0]).toMatchObject({ stepId: 'plan', role: 'planner', model: 'test-model' });
    expect(worker.requests[0]?.timeoutMs).toBe(30 * 60_000);
    expect(worker.requests[0]?.timeoutMs).not.toBe(15 * 60_000);
    expect(worker.requests[0]?.prompt).toContain('Read the context pack at context/pack.json.');
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'plan_contract'").map((row) => JSON.parse(String(row.payload_json)))).toEqual([
      { valid: true, approvable: true, questions: [] },
    ]);
    const stored = state.rows("SELECT payload_json FROM events WHERE type = 'plan_contract'")[0]?.payload_json;
    expect(Object.keys(JSON.parse(String(stored)))).toEqual(['valid', 'approvable', 'questions']);
  });

  test('a planner that changes another worktree file is a breach and that file is restored', async () => {
    const { state, result } = await runArrangedPlan('plan-breach');

    expect(result).toEqual({ status: 'breach' });
    expect(state.status()).toBe('breach');
    expect(readFileSync(join(state.worktree, 'src/app.ts'), 'utf8')).toBe(APP_TS);
    expect(result).not.toHaveProperty('nextCommand');
    expect(state.status()).not.toBe('awaiting_approval');
  });

  test('the existing runner writes a done checkpoint for the plan step', async () => {
    const { state, worker, result } = await runArrangedPlan('plan-only');

    expect(result.status).toBe('awaiting_approval');
    expect(state.rows("SELECT step, status, exit_reason FROM steps WHERE step = 'plan'")).toEqual([
      { step: 'plan', status: 'done', exit_reason: 'ok' },
    ]);
    expect(worker.requests).toHaveLength(1);
  });
});

const SYMLINK_ERROR = 'plan.md in the worktree is a symlink.';
const MISSING_ALLOWED = 'plan.md front matter is missing allowed_paths.';
const PRIOR = '# Prior\n\nTracked plan.\n';

function planContracts(state: ReturnType<typeof arrangePlan>['state']) {
  return state.rows("SELECT payload_json FROM events WHERE type = 'plan_contract'").map((row) => String(row.payload_json));
}

function linkToOutside({ worktree, tempDir }: { worktree: string; tempDir: string }): string {
  const outside = join(tempDir, 'outside.md');
  writeFileSync(outside, PLAN_BODY);
  symlinkSync(outside, join(worktree, 'plan.md'));
  return outside;
}

describe('runPlan puts the worktree plan.md back on every exit', () => {
  test('a breach leaves no scratch plan.md and no run-folder plan', async () => {
    const { state, result } = await runArrangedPlan('plan-breach');

    expect(result).toEqual({ status: 'breach' });
    expect(existsSync(join(state.worktree, 'plan.md'))).toBe(false);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'))).toBe(false);
    expect(readFileSync(join(state.worktree, 'src/app.ts'), 'utf8')).toBe(APP_TS);
  });

  test('a pre-step plan.md is restored and the run folder receives the new plan', async () => {
    const arranged = arrangePlan('plan-only');
    const { state } = arranged;
    writeFileSync(join(state.worktree, 'plan.md'), PRIOR);
    const { result } = await runArranged(arranged);

    expect(result).toEqual({
      status: 'awaiting_approval',
      next: 'Approve the plan with factory approve FE-123.',
      nextCommand: 'factory approve FE-123',
      parts: 1,
    });
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), 'utf8')).toBe(PLAN_BODY);
    expect(readFileSync(join(state.worktree, 'plan.md'), 'utf8')).toBe(PRIOR);
    const events = planContracts(state);
    expect(events.map((event) => JSON.parse(event))).toEqual([{ valid: true, approvable: true, questions: [] }]);
    expect(Object.keys(JSON.parse(events[0] ?? '{}'))).toEqual(['valid', 'approvable', 'questions']);
  });

  test('a symlink at plan.md is not copied and only the link is removed', async () => {
    let outside = '';
    const arranged = arrangePlan('plan-quiet', (paths) => {
      outside = linkToOutside(paths);
    });
    const { state, worker, result } = await runArranged(arranged);

    expect(result).toEqual({ status: 'needs_human', error: SYMLINK_ERROR });
    expect(worker.requests).toHaveLength(1);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'))).toBe(false);
    expect(existsSync(join(state.worktree, 'plan.md'))).toBe(false);
    expect(readFileSync(outside, 'utf8')).toBe(PLAN_BODY);
    const events = planContracts(state);
    expect(events.map((event) => JSON.parse(event))).toEqual([
      { valid: false, approvable: false, error: SYMLINK_ERROR, questions: [] },
    ]);
    expect(Object.keys(JSON.parse(events[0] ?? '{}'))).toEqual(['valid', 'approvable', 'error', 'questions']);
    expect(
      state.rows("SELECT payload_json FROM events WHERE type = 'run_stop'").map((row) => JSON.parse(String(row.payload_json))),
    ).toEqual([{ next: SYMLINK_ERROR }]);
  });

  test('a symlink at plan.md stops needs_human with one run_stop and no report.md', async () => {
    const arranged = arrangePlan('plan-quiet', (paths) => {
      linkToOutside(paths);
    });
    const { state, result } = await runArranged(arranged);

    expect(result).toEqual({ status: 'needs_human', error: 'plan.md in the worktree is a symlink.' });
    expect(state.status()).toBe('needs_human');
    expect(
      state.rows("SELECT payload_json FROM events WHERE type = 'run_stop'").map((row) => JSON.parse(String(row.payload_json))),
    ).toEqual([{ next: 'plan.md in the worktree is a symlink.' }]);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'report.md'))).toBe(false);
  });

  test('a pre-step symlink is restored and its target is not copied', async () => {
    const arranged = arrangePlan('plan-quiet');
    const outside = linkToOutside({ worktree: arranged.state.worktree, tempDir: arranged.tempDir });
    const { state, worker, result } = await runArranged(arranged);

    expect(result).toEqual({ status: 'needs_human', error: SYMLINK_ERROR });
    expect(worker.requests).toHaveLength(1);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'))).toBe(false);
    expect(readFileSync(outside, 'utf8')).toBe(PLAN_BODY);
    expect(lstatSync(join(state.worktree, 'plan.md')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(state.worktree, 'plan.md'))).toBe(outside);
  });

  test('a second invalid plan leaves no scratch plan.md', async () => {
    const { state, worker, result } = await runArrangedPlan('plan-invalid');

    expect(result).toEqual({ status: 'needs_human', error: MISSING_ALLOWED });
    expect(worker.requests).toHaveLength(2);
    expect(existsSync(join(state.worktree, 'plan.md'))).toBe(false);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'))).toBe(false);
    const events = planContracts(state);
    const invalid = { valid: false, approvable: false, error: MISSING_ALLOWED, questions: [] };
    expect(events.map((event) => JSON.parse(event))).toEqual([invalid, invalid]);
    expect(Object.keys(JSON.parse(events[0] ?? '{}'))).toEqual(['valid', 'approvable', 'error', 'questions']);
  });

  test('an early stop leaves no scratch plan.md', async () => {
    const { state, result } = await runArrangedPlan('plan-stopped');

    expect(result).toEqual({ status: 'needs_human' });
    expect(existsSync(join(state.worktree, 'plan.md'))).toBe(false);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'))).toBe(false);
    expect(planContracts(state)).toEqual([]);
  });

  test('a planner that exits non-zero records one needs_human run_stop naming exit_nonzero', async () => {
    const { state, result } = await runArrangedPlan('plan-stopped');

    expect(result).toEqual({ status: 'needs_human' });
    expect(state.status()).toBe('needs_human');
    expect(
      state.rows("SELECT status, payload_json FROM events WHERE type = 'run_stop'").map((row) => ({
        status: String(row.status),
        next: JSON.parse(String(row.payload_json)).next as string,
      })),
    ).toEqual([{ status: 'needs_human', next: 'The plan step failed (exit_nonzero).' }]);
  });
});
