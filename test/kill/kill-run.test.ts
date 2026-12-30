import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { abandonRun } from '../../src/abandon/abandon-run.js';
import { runRecorded } from '../../src/gates/gate.js';
import { killRun } from '../../src/kill/kill-run.js';
import { createFakeProcessTable, createPosixProcessTable } from '../../src/ports/process-table.js';
import { createGateCommandRunner } from '../../src/ports/shell-command.js';
import { createPosixSpawner, type Spawner } from '../../src/ports/spawner.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import { transition } from '../../src/run-state/transition.js';
import { createWorktree } from '../../src/worktree/create.js';
import { eventsOf } from '../support/worktree-fixture.js';
import { allGone, recordingSpawner, startWorkerInRun, withClock } from '../support/kill.js';
import { childRecorded, cleanupRunStateTest, runStateFixture, stepSpec } from '../support/run-state.js';
import { isAlive, waitFor } from '../support/worker-runtime.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupRunStateTest();
});

const GRACE_MS = 300;

/** A Spawner that starts nothing and reports every tree as already gone. */
const goneSpawner: Spawner = {
  spawn: async () => {
    throw new Error('this test starts no children');
  },
  termTree: async () => 'gone',
  killTree: async () => 'gone',
};

const killedEvents = (state: ReturnType<typeof runStateFixture>) => eventsOf(state.fx.reader, 'run-1', 'killed');

const endedAt = (state: ReturnType<typeof runStateFixture>) =>
  state.rows('SELECT ended_at FROM processes').map((row) => row.ended_at);

describe('killRun on a run whose process row is a recycled pid', () => {
  test('killRun on a run whose process row is a recycled pid still moves the run to killed, writes the event, and does not signal that pid', async () => {
    const state = runStateFixture();
    createWorktree(state.fx.options());
    state.arrange('building');
    const processTable = createFakeProcessTable();
    const spawner = createPosixSpawner({ processTable, deps: state.fx.deps });
    // A real child that this test starts under the temp home; the fake table then claims its pid was recycled.
    const child = await spawner.spawn({ command: '/bin/sleep', args: ['30'], cwd: state.worktree });
    state.fx.log.appendProcess({ run_id: 'run-1', step: 'implement', pid: child.pid, command: '/bin/sleep 30', start_time: child.startTime });
    processTable.plantRecycledPid(child.pid, 'some-other-program');

    try {
      await withClock(killRun({ run: state.run, spawner, processTable, graceMs: GRACE_MS }), state.fx.deps);

      expect(isAlive(child.pid)).toBe(true);
      expect(state.status()).toBe('killed');
      expect(killedEvents(state)).toHaveLength(1);
      expect(existsSync(state.worktree)).toBe(true);
      expect(endedAt(state)).toEqual([expect.any(String)]);
    } finally {
      process.kill(child.pid, 'SIGKILL'); // the pid is the one this test started
      await child.exit;
    }
  });
});

describe('killRun on a worker that ignores SIGTERM', () => {
  test('a fake worker that spawns children and ignores SIGTERM is sent a polite stop, then escalated with SIGKILL, and the tree is gone within the injectable grace', async () => {
    const state = runStateFixture();
    const worker = await startWorkerInRun(state, 'ignore-sigterm-children', 2);
    const processTable = createPosixProcessTable();
    const { spawner, calls } = recordingSpawner(createPosixSpawner({ processTable, deps: state.fx.deps }));
    const before = state.fx.deps.now();

    await withClock(killRun({ run: state.run, spawner, processTable, graceMs: GRACE_MS }), state.fx.deps);

    expect(calls).toEqual([
      { op: 'term', pid: worker.pid, startTime: worker.startTime, result: 'killed' },
      { op: 'kill', pid: worker.pid, startTime: worker.startTime, result: 'killed' },
    ]);
    expect(state.fx.deps.now() - before).toBeLessThanOrEqual(GRACE_MS + 100);
    await allGone([worker.pid, ...worker.descendants]);
    expect(existsSync(state.worktree)).toBe(true);
    expect(state.status()).toBe('killed');
    await worker.step.result;
  }, 20_000);
});

describe('killRun while another command works on the run', () => {
  test('a running gate is stopped, its result is dropped and a second gate does not start', async () => {
    const state = runStateFixture();
    createWorktree(state.fx.options());
    state.arrange('gating');
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps: state.fx.deps });
    const gate = { context: state.context, runId: 'run-1', step: 'gates.test', run: createGateCommandRunner(state.fx.deps) };
    const gateOptions = { cwd: state.worktree, timeoutMs: 60_000 };
    // Two commands, so the shell stays and the sleep is its child.
    const running = expect(runRecorded(gate, 'sleep 30; true', gateOptions)).rejects.toMatchObject({ code: 'run_killed' });
    await childRecorded(state);
    const pid = Number(state.rows('SELECT pid FROM processes')[0]?.pid);

    const result = await withClock(killRun({ run: state.run, spawner, processTable, graceMs: GRACE_MS }), state.fx.deps);

    await running;
    expect(result.processes).toMatchObject([{ pid, term: 'killed' }]);
    await waitFor(() => !isAlive(-pid)); // the whole process group
    expect(endedAt(state)).toEqual([expect.any(String)]);
    await expect(runRecorded(gate, 'touch started.txt', gateOptions)).rejects.toMatchObject({ code: 'run_killed' });
    expect(existsSync(join(state.worktree, 'started.txt'))).toBe(false);
  });

  test('a process that starts as the run is killed is refused and its row is ended', async () => {
    const state = runStateFixture();
    state.arrange('gating');
    transition(state.context, 'run-1', 'killed');

    expect(() => state.fx.log.appendProcess({ run_id: 'run-1', step: 'gates.test', pid: 4242, command: 'npm test' })).toThrow('was killed');

    expect(endedAt(state)).toEqual([expect.any(String)]);
  });

  test('a worker that dies from the kill leaves the run killed and the next step is not started', async () => {
    const state = runStateFixture();
    createWorktree(state.fx.options());
    state.arrange('building');
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps: state.fx.deps });
    const worker = state.scenarioRuntime('hang');
    const steps = [stepSpec('first'), stepSpec('second')];
    const running = runSteps({ run: state.run, runtime: worker.runtime, phase: 'building', cwd: state.worktree, steps });
    await childRecorded(state);

    await withClock(killRun({ run: state.run, spawner, processTable, graceMs: GRACE_MS }), state.fx.deps);

    await expect(running).resolves.toMatchObject({ status: 'killed', ran: ['first'] });
    expect(state.status()).toBe('killed');
    expect(state.rows('SELECT step, status, exit_reason FROM steps')).toEqual([{ step: 'first', status: 'failed', exit_reason: 'killed' }]);
  });
});

describe('abandonRun while another command works on the run', () => {
  test('a worker that dies from the abandon ends that command as run_killed and the next step is not started', async () => {
    const state = runStateFixture();
    createWorktree(state.fx.options());
    state.arrange('building');
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps: state.fx.deps });
    const worker = state.scenarioRuntime('hang');
    const steps = [stepSpec('first'), stepSpec('second')];
    const running = expect(runSteps({ run: state.run, runtime: worker.runtime, phase: 'building', cwd: state.worktree, steps })).rejects.toMatchObject({
      code: 'run_killed',
      message: 'Run run-1 of FE-123 was abandoned, so nothing more was started.',
    });
    await childRecorded(state);

    await withClock(abandonRun({ run: state.run, spawner, processTable, graceMs: GRACE_MS, reason: 'superseded' }), state.fx.deps);

    await running;
    expect(worker.requests).toHaveLength(1);
    expect(state.status()).toBe('abandoned');
    expect(state.rows('SELECT step, status, exit_reason FROM steps')).toEqual([{ step: 'first', status: 'failed', exit_reason: 'killed' }]);
  });

  test('a gate does not start on an abandoned run', async () => {
    const state = runStateFixture();
    state.arrange('gating');
    transition(state.context, 'run-1', 'abandoned');
    const gate = { context: state.context, runId: 'run-1', step: 'gates.test', run: () => Promise.reject(new Error('the gate started')) };

    await expect(runRecorded(gate, 'npm test', { cwd: state.fx.repo.path, timeoutMs: 1000 })).rejects.toMatchObject({ code: 'run_killed' });
  });

  test('a status write that lost the race to the abandon is refused and the run stays abandoned', () => {
    const state = runStateFixture();
    state.arrange('abandoned');

    expect(() => state.fx.log.updateRunStatus('run-1', 'needs_human', undefined, true)).toThrow('was abandoned');

    expect(state.status()).toBe('abandoned');
  });
});

describe('a killed run is left resumable', () => {
  test('after killRun the run status is killed, the worktree directory still exists, and a resume transition back to building is accepted', async () => {
    const state = runStateFixture();
    createWorktree(state.fx.options());
    state.arrange('building');
    state.fx.log.appendProcess({ run_id: 'run-1', step: 'implement', pid: 4242, command: 'example-worker --print', start_time: 'start of 4242' });

    await withClock(
      killRun({
        run: state.run,
        spawner: goneSpawner,
        processTable: createFakeProcessTable(),
        graceMs: GRACE_MS,
      }),
      state.fx.deps,
    );

    expect(state.status()).toBe('killed');
    expect(existsSync(state.worktree)).toBe(true);
    expect(endedAt(state)).toEqual([expect.any(String)]);
    // FAC-20: a stopped run goes back to the phase it left, here building.
    transition(state.context, 'run-1', 'building', { resume: true });
    expect(state.status()).toBe('building');
    expect(existsSync(state.worktree)).toBe(true);
  });
});

describe('killRun goes through ProcessTable and Spawner', () => {
  test('killRun looks up process rows and calls termTree and killTree with the recorded pid and start time; it does not call process.kill', async () => {
    const state = runStateFixture();
    state.arrange('building');
    const command = 'example-worker --print';
    state.fx.log.appendProcess({ run_id: 'run-1', step: 'implement', pid: 4242, command, start_time: 'start of 4242' });
    const processTable = createFakeProcessTable();
    processTable.record({ pid: 4242, command, startedAt: 0, startTime: 'start of 4242' }); // still matches, so the polite stop did not end it
    const { spawner, calls } = recordingSpawner({
      spawn: goneSpawner.spawn,
      termTree: async () => 'killed',
      killTree: async () => 'killed',
    });
    const signal = vi.spyOn(process, 'kill').mockImplementation(() => true);

    await withClock(killRun({ run: state.run, spawner, processTable, graceMs: GRACE_MS }), state.fx.deps);

    expect(calls).toEqual([
      { op: 'term', pid: 4242, startTime: 'start of 4242', result: 'killed' },
      { op: 'kill', pid: 4242, startTime: 'start of 4242', result: 'killed' },
    ]);
    expect(signal).not.toHaveBeenCalled();

    // Static check: neither the kill library nor the command module names process.kill.
    const root = join(import.meta.dirname, '..', '..', 'src');
    const files = [
      ...readdirSync(join(root, 'kill')).map((name) => join(root, 'kill', name)),
      join(root, 'cli', 'kill.ts'),
    ];
    expect(files.length).toBeGreaterThan(1);
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/process\.kill\s*\(/);
    }
  });
});

test('killRun marks the open running step failed with exit_reason killed and leaves a done step alone', async () => {
  const state = runStateFixture();
  state.arrange('building');
  state.fx.log.upsertStep({
    run_id: 'run-1',
    step: 'plan',
    attempt: 1,
    status: 'done',
    started_at: '2026-12-01T00:01:00.000Z',
    ended_at: '2026-12-01T00:02:00.000Z',
  });
  state.fx.log.upsertStep({
    run_id: 'run-1',
    step: 'build',
    attempt: 1,
    status: 'running',
    started_at: '2026-12-01T00:03:00.000Z',
  });

  await withClock(
    killRun({
      run: state.run,
      spawner: goneSpawner,
      processTable: createFakeProcessTable(),
      graceMs: GRACE_MS,
    }),
    state.fx.deps,
  );

  const rows = state.rows('SELECT step, status, exit_reason, ended_at FROM steps');
  const build = rows.find((row) => row.step === 'build');
  const plan = rows.find((row) => row.step === 'plan');
  expect(build?.status).toBe('failed');
  expect(build?.exit_reason).toBe('killed');
  expect(typeof build?.ended_at).toBe('string');
  expect(plan).toEqual({ step: 'plan', status: 'done', exit_reason: null, ended_at: '2026-12-01T00:02:00.000Z' });
  expect(killedEvents(state)).toHaveLength(1);
  expect(state.status()).toBe('killed');
});
