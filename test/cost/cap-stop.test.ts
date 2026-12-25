import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createStatusCommand } from '../../src/cli/status.js';
import { writeReport } from '../../src/run-folder/report.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { runCapture } from '../support/cli-harness.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, stepSpec, type RunStateFixture } from '../support/run-state.js';
import { cappedBuilding, costOptions, MINUTE_MS, nextActionSection } from '../support/cost.js';

afterEach(cleanupRunStateTest);

function reportOf(state: RunStateFixture): string {
  const path = writeReport({ env: state.fx.sb.env, log: state.fx.reader, runId: 'run-1', worktreePath: state.worktree });
  expect(path).toBe(join(state.runFolder, 'runs', 'run-1', 'report.md'));
  return readFileSync(path, 'utf8');
}

describe('reaching a cap stops the run as budget or timeout, keeps the worktree, and says what to do next', () => {
  test('when summed cost reaches the effective dollar cap the run stops as budget, the worktree is still there, and the report or error names the spend and factory resume with --cap', async () => {
    // Each step reports $1.25; the cap of $2.50 is reached by the second one, so the third never starts.
    const { state, worker, options } = cappedBuilding('usage-reported-cost', { capUsd: 2.5 });

    const outcome = await runSteps(options([stepSpec('first'), stepSpec('second'), stepSpec('third')]));

    expect(outcome.status).toBe('budget');
    expect(state.status()).toBe('budget');
    expect(worker.requests.map((request) => request.stepId)).toEqual(['first', 'second']);
    expect(existsSync(state.worktree)).toBe(true);
    const next = nextActionSection(reportOf(state));
    expect(next).toContain('$2.50');
    expect(next).toContain('factory resume FE-123');
    expect(next).toContain('--cap');
  });

  test('when elapsed wall-clock reaches the flow minutes the run stops as timeout, the worktree is still there, and the report or error names the elapsed time and the next action', async () => {
    // The first step takes the whole 30 minutes of the flow, so the second never starts.
    const { state, worker, options } = cappedBuilding('session-id', {
      capUsd: 5,
      cost: costOptions({ minutes: 30, expectedUsage: [] }),
      onStart: (current, request) => {
        if (request.stepId === 'first') current.fx.deps.advance(30 * MINUTE_MS);
      },
    });

    const outcome = await runSteps(options([stepSpec('first'), stepSpec('second')]));

    expect(outcome.status).toBe('timeout');
    expect(state.status()).toBe('timeout');
    expect(worker.requests.map((request) => request.stepId)).toEqual(['first']);
    expect(existsSync(state.worktree)).toBe(true);
    const next = nextActionSection(reportOf(state));
    expect(next).toContain('30 min');
    expect(next).toContain('factory resume FE-123');
    expect(next).toContain('--minutes');
  });

  test("a step's timeoutMs is tightened to the wall-clock that remains in the run", async () => {
    const { state, worker, options } = cappedBuilding('session-id', {
      capUsd: 5,
      cost: costOptions({ minutes: 30, expectedUsage: [] }),
    });
    state.fx.deps.advance(29 * MINUTE_MS);

    await runSteps(options([stepSpec('implement', { timeoutMs: 600_000 })]));

    expect(worker.requests[0]?.timeoutMs).toBe(MINUTE_MS);
  });

  test('a wall-clock timeout keeps its stored next on factory status', async () => {
    const { state, options } = cappedBuilding('session-id', {
      capUsd: 5,
      cost: costOptions({ minutes: 30, expectedUsage: [] }),
      onStart: (current, request) => {
        if (request.stepId === 'first') current.fx.deps.advance(30 * MINUTE_MS);
      },
    });

    await runSteps(options([stepSpec('first'), stepSpec('second')]));
    state.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'route',
      payload: {
        flow: 'A',
        tier: 'T1',
        size: 'S',
        clarity: 'clear',
        ui_involvement: 'none',
        contract_need: 'none',
        rule: 'example',
        decision: 'accept',
        reason: 'example',
        next: 'factory run FE-123',
        paths: [],
      },
    });

    const savedHome = process.env.HOME;
    const savedFactoryHome = process.env.FACTORY_HOME;
    pointEnvAt(state);
    try {
      const status = await runCapture(['status', 'FE-123'], {
        cwd: state.fx.repo.path,
        commands: { status: createStatusCommand({ deps: state.fx.deps, processTable: createFakeProcessTable() }) },
      });
      expect(status.exitCode, status.stderr).toBe(0);
      expect(status.stdout).toContain('factory resume FE-123 --minutes +15');
      expect(status.stdout).toContain('wall-clock cap');
    } finally {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      if (savedFactoryHome === undefined) delete process.env.FACTORY_HOME;
      else process.env.FACTORY_HOME = savedFactoryHome;
    }
  });
});
