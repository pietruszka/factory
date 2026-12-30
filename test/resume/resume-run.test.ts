import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { openWriteScope } from '../../src/write-scope/guard.js';
import { parseEnvelope } from '../support/cli-harness.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { scopeConfig } from '../support/write-scope.js';
import { eventsOf, listedWorktrees } from '../support/worktree-fixture.js';
import {
  baseCommitOf,
  commitInWorktree,
  headOf,
  pointEnvAt,
  resumeCli,
  seedCost,
  startedSteps,
  statusTrail,
  stoppedRun,
} from '../support/resume.js';

let previous: { HOME: string | undefined; FACTORY_HOME: string | undefined };

beforeEach(() => {
  previous = { HOME: process.env.HOME, FACTORY_HOME: process.env.FACTORY_HOME };
});

afterEach(async () => {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await cleanupRunStateTest();
});

function setup(opts: Parameters<typeof runStateFixture>[0] = {}): RunStateFixture {
  const state = runStateFixture(opts);
  pointEnvAt(state);
  return state;
}

describe('resuming a stopped run', () => {
  test('resuming a killed run returns to the phase the run left and not to a later phase', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    const phases: string[] = [];
    const worker = state.scenarioRuntime('build-edit', () => phases.push(state.status()));

    const run = await resumeCli(state, ['FE-123'], worker);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(phases).toEqual(['building']);
    const trail = statusTrail(state);
    expect(trail.slice(trail.indexOf('killed'))).toEqual(['killed', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr', 'passed']);
  });

  test('a stop whose phase the event log does not name is refused and nothing is started', async () => {
    const state = setup();
    stoppedRun(state, { left: 'verifying', stop: 'killed' });
    state.arrange('interrupted');
    const worker = state.scenarioRuntime('build-edit');

    const run = await resumeCli(state, ['FE-123'], worker);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(run.stderr).toContain('does not say which phase it left');
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('interrupted');
  });
});

describe('resuming beside another building run', () => {
  test.each(['building', 'verifying'] as const)('a run that left %s is refused while its files are in use, and nothing changes', async (left) => {
    const state = setup();
    stoppedRun(state, { left, stop: 'killed' });
    state.fx.addBuilding('run-2', 'FE-2', ['src/list/**']);
    const events = state.rows('SELECT id FROM events').length;
    const worker = state.scenarioRuntime('build-edit');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(parseEnvelope(run).errors[0]).toMatchObject({ code: 'worktree_overlap', where: 'run-2' });
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('killed');
    expect(state.rows('SELECT id FROM events')).toHaveLength(events);
  });

  test('it goes on beside a run that holds other files, and holds the files of its plan again', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    state.fx.addBuilding('run-2', 'FE-2', ['docs/**']);

    const run = await resumeCli(state, ['FE-123'], state.scenarioRuntime('build-edit'));

    expect(run.exitCode, run.stderr).toBe(0);
    expect(eventsOf(state.fx.reader, 'run-1', 'paths_claimed').map(({ payload }) => payload)).toEqual([
      { allowed_paths: ['src/**', 'operator.txt', 'ready.txt', 'latch.txt'] },
    ]);
  });
});

describe('a run that another factory command works on', () => {
  /** Records `pid` as the factory command that works on the run. The test runner's parent stands in for a live one. */
  async function claimedBy(state: RunStateFixture, pid: number, startTime?: string): Promise<void> {
    const start = startTime ?? (await createPosixProcessTable().startTime(pid));
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'owner.json'), JSON.stringify({ pid, start_time: start }));
  }

  test('is refused as run_in_use, and nothing is stopped, written or started', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'interrupted' });
    state.context.log.appendProcess({ run_id: 'run-1', step: 'build', pid: 4242, command: 'example-worker', start_time: 'start of 4242' });
    await claimedBy(state, process.ppid);
    const events = state.rows('SELECT id FROM events').length;
    const worker = state.scenarioRuntime('build-edit');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(parseEnvelope(run).errors[0]).toMatchObject({ code: 'run_in_use' });
    expect(run.stdout).toContain(`(pid ${process.ppid})`);
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('interrupted');
    expect(state.rows('SELECT id FROM events')).toHaveLength(events);
    expect(state.rows('SELECT ended_at FROM processes WHERE pid = 4242')).toEqual([{ ended_at: null }]);
  });

  test('goes on when the pid of that command now belongs to another process, and records this command', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    await claimedBy(state, process.ppid, 'Mon Jan 1 00:00:00 2001');

    const run = await resumeCli(state, ['FE-123'], state.scenarioRuntime('build-edit'));

    expect(run.exitCode, run.stderr).toBe(0);
    const owner: unknown = JSON.parse(readFileSync(join(state.runFolder, 'runs', 'run-1', 'owner.json'), 'utf8'));
    expect(owner).toEqual({ pid: process.pid, start_time: expect.stringMatching(/\d/) });
  });
});

describe('a step that a crash left unchecked', () => {
  /** Starts a guarded `build` that edits `file` and never ends, as when the factory process dies in the middle of it. */
  function crashedAfterEditing(state: RunStateFixture, file: string): void {
    stoppedRun(state, { left: 'building', stop: 'interrupted', steps: [{ step: 'build', status: 'running' }] });
    const scope = openWriteScope(
      { context: state.context, runId: 'run-1' },
      { config: scopeConfig({ protected_globs: ['README.md'] }), tempDir: join(state.fx.sb.tmp, 'scratch') },
    );
    mkdirSync(join(state.fx.sb.tmp, 'scratch'), { recursive: true });
    void scope.guard({ role: 'builder', stepId: 'build', attempt: 1, cwd: state.worktree }, () => new Promise<void>(() => undefined));
    writeFileSync(join(state.worktree, file), 'edited\n');
  }

  test('its forbidden edit is put back and the resume ends the run as a breach without starting a worker', async () => {
    const state = setup();
    crashedAfterEditing(state, 'README.md');
    const worker = state.scenarioRuntime('build-edit');

    const run = await resumeCli(state, ['FE-123'], worker);

    expect(run.exitCode, run.stderr).toBe(3);
    expect(run.stderr).toContain('README.md');
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('breach');
    expect(readFileSync(join(state.worktree, 'README.md'), 'utf8')).toBe('example\n');
    expect(state.rows('SELECT step, attempt, status, exit_reason FROM steps')).toEqual([{ step: 'build', attempt: 1, status: 'failed', exit_reason: 'breach' }]);
  });

  test('an allowed edit is kept and the run goes on', async () => {
    const state = setup();
    crashedAfterEditing(state, 'src/app.ts');

    const run = await resumeCli(state, ['FE-123'], state.scenarioRuntime('build-edit'));

    expect(run.exitCode, run.stderr).toBe(0);
    expect(state.status()).toBe('passed');
  });

  test('a breach that was logged before the run could be stopped still ends it', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    state.fx.log.appendEvent({ run_id: 'run-1', type: 'write_scope', step: 'build', attempt: 1, status: 'breach', payload: { changes: [], restored: ['README.md'] } });

    const run = await resumeCli(state, ['FE-123'], state.scenarioRuntime('build-edit'));

    expect(run.exitCode, run.stderr).toBe(3);
    expect(state.status()).toBe('breach');
  });

  test('a damaged record is refused and the run stays stopped', async () => {
    const state = setup();
    crashedAfterEditing(state, 'README.md');
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'write-scope.json'), '{');
    const worker = state.scenarioRuntime('build-edit');

    const run = await resumeCli(state, ['FE-123'], worker);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('interrupted');
  });
});

describe('commits made in the worktree become the new base', () => {
  test('after commits are made in the existing worktree, resume stores that HEAD as runs.base_commit and the next step runs with that commit as HEAD', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    const pinned = baseCommitOf(state);
    const operatorHead = commitInWorktree(state.worktree, 'operator.txt', 'added by the operator\n');
    const headAtStart: string[] = [];
    const worker = state.scenarioRuntime('build-edit', (request) => headAtStart.push(headOf(request.cwd)));

    await resumeCli(state, ['FE-123'], worker);

    expect(operatorHead).not.toBe(pinned);
    expect(baseCommitOf(state)).toBe(operatorHead);
    expect(headAtStart).toEqual([operatorHead]);
    // The same worktree was reused: no second one was created.
    expect(listedWorktrees(state.fx.repo.path).filter((path) => path === state.worktree)).toHaveLength(1);
    expect(eventsOf(state.fx.reader, 'run-1', 'worktree_created')).toHaveLength(1);
    expect(existsSync(state.worktree)).toBe(true);
  });
});

describe('cost is summed across attempts', () => {
  test('cost from the resumed attempt is summed with prior attempts when checking the dollar cap', async () => {
    // $1.25 was spent before the stop. The resumed attempt reports another $1.25, which reaches the $2.50 cap.
    const state = setup({ run: { cap_usd_effective: 2.5 } });
    stoppedRun(state, { left: 'building', stop: 'killed', steps: [{ step: 'build', status: 'failed' }] });
    seedCost(state, 'build', 1, 1.25);
    const worker = state.scenarioRuntime('usage-reported-cost');

    await resumeCli(state, ['FE-123'], worker);

    expect(startedSteps(worker)).toEqual(['build']);
    expect(state.status()).toBe('budget');
    expect(eventsOf(state.fx.reader, 'run-1', 'run_stop').at(-1)?.payload).toMatchObject({ spentUsd: 2.5 });
  });
});
