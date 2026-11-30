import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runPlan } from '../../src/run-state/plan.js';
import { createWorktree } from '../../src/worktree/create.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';
import { scopeConfig } from '../support/write-scope.js';

afterEach(cleanupRunStateTest);

const APP_TS = 'export const app = 1;\n';
const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/example.test.ts::example criterion"\n  - ac: 2\n    test: "test/example.test.ts::another criterion"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';

function arrangePlan(scenario: string) {
  const state = runStateFixture();
  createWorktree(state.fx.options());
  state.arrange('routing');
  const tempDir = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const worker = state.scenarioRuntime(scenario);
  return { state, worker, tempDir };
}

async function runArrangedPlan(scenario: string) {
  const arranged = arrangePlan(scenario);
  const result = await runPlan({
    ...arranged.state.context,
    runtime: arranged.worker.runtime,
    runId: 'run-1',
    worktree: arranged.state.worktree,
    model: 'test-model',
    writeScope: { config: scopeConfig(), tempDir: arranged.tempDir },
    packPath: 'context/pack.json',
    criteria: [{ ac: 1, text: 'Example criteria' }],
    protectedGlobs: [],
    cost: { rateTable: {}, minutes: 30, expectedUsage: [] },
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
    });
    expect(state.status()).toBe('awaiting_approval');
    expect(readFileSync(join(state.runFolder, 'plan.md'), 'utf8')).toBe(PLAN_BODY);
    expect(existsSync(join(state.worktree, 'plan.md'))).toBe(false);
    expect(readFileSync(join(state.worktree, 'src/app.ts'), 'utf8')).toBe(APP_TS);
    expect(worker.requests).toHaveLength(1);
    expect(worker.requests[0]).toMatchObject({ stepId: 'plan', role: 'planner', model: 'test-model' });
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
