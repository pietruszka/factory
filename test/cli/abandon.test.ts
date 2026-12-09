import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createWorktree } from '../../src/worktree/create.js';
import { runCapture, parseEnvelope } from '../support/cli-harness.js';
import { allGone, startWorkerInRun } from '../support/kill.js';
import { resumeCli } from '../support/resume.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { eventsOf } from '../support/worktree-fixture.js';

let previousFactoryHome: string | undefined;

beforeEach(() => {
  previousFactoryHome = process.env.FACTORY_HOME;
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (previousFactoryHome === undefined) {
    delete process.env.FACTORY_HOME;
  } else {
    process.env.FACTORY_HOME = previousFactoryHome;
  }
  await cleanupRunStateTest();
});

/** `run-1` for example-frontend / FE-123, with HOME and FACTORY_HOME pointing at its temp folder. */
function setup(): RunStateFixture {
  const state = runStateFixture();
  process.env.HOME = state.fx.sb.tmp;
  process.env.FACTORY_HOME = state.fx.sb.home;
  return state;
}

/** Runs `factory abandon ...` from inside the disposable example-frontend checkout. */
const abandon = (state: RunStateFixture, args: string[]) => runCapture(['abandon', ...args], { cwd: state.fx.repo.path });

/** A real worktree whose latest `worktree_created` event allows `src/**`, then status `timeout`. */
function timeoutWithPaths(state: RunStateFixture): void {
  createWorktree(state.fx.options({ allowedPaths: ['src/**'] }));
  state.arrange('timeout');
}

const outcomeRows = (state: RunStateFixture) => state.rows('SELECT outcome, reason, note FROM outcomes');

describe('factory abandon FE-123', () => {
  test('factory abandon FE-123 on a timeout run exits 0, records abandoned, and keeps the worktree', async () => {
    const state = setup();
    timeoutWithPaths(state);

    const run = await abandon(state, ['FE-123', '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(envelope.next_command).toBe('factory run FE-123');
    expect(state.status()).toBe('abandoned');
    expect(eventsOf(state.fx.reader, 'run-1', 'abandoned')).toHaveLength(1);
    expect(outcomeRows(state)).toEqual([{ outcome: 'abandoned', reason: 'superseded', note: null }]);
    expect(existsSync(state.worktree)).toBe(true);
  });

  test('after that abandon, a run of FE-124 with allowed paths src/** is not worktree_overlap', async () => {
    const state = setup();
    timeoutWithPaths(state);
    expect((await abandon(state, ['FE-123'])).exitCode, 'abandon').toBe(0);
    state.fx.addRun({ run_id: 'run-2', ticket: 'FE-124' });

    const created = createWorktree(state.fx.options({ runId: 'run-2', ticket: 'FE-124', allowedPaths: ['src/**'] }));

    expect(existsSync(created.path)).toBe(true);
  });

  test('factory resume FE-123 on that abandoned run exits 2 as run_not_resumable', async () => {
    const state = setup();
    state.arrange('abandoned');
    const worker = state.scenarioRuntime('hang');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]?.code).toBe('run_not_resumable');
    expect(state.status()).toBe('abandoned');
    expect(worker.requests).toEqual([]);
  });

  test('factory abandon FE-123 --reason scope --note "wrong ticket" stops the live fake process and stores that reason and note', async () => {
    const state = setup();
    const worker = await startWorkerInRun(state, 'hang');

    const run = await abandon(state, ['FE-123', '--reason', 'scope', '--note', 'wrong ticket']);

    expect(run.exitCode, run.stderr).toBe(0);
    await allGone([worker.pid, ...worker.descendants]);
    expect(state.status()).toBe('abandoned');
    expect(outcomeRows(state)).toEqual([{ outcome: 'abandoned', reason: 'scope', note: 'wrong ticket' }]);
    expect(existsSync(state.worktree)).toBe(true);
    await worker.step.result;
  }, 20_000);

  test('a second abandon of FE-123 exits 2 and writes nothing more', async () => {
    const state = setup();
    timeoutWithPaths(state);
    expect((await abandon(state, ['FE-123'])).exitCode).toBe(0);

    const run = await abandon(state, ['FE-123', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors[0]?.code).toBe('run_not_found');
    expect(eventsOf(state.fx.reader, 'run-1', 'abandoned')).toHaveLength(1);
    expect(outcomeRows(state)).toHaveLength(1);
    expect(state.status()).toBe('abandoned');
  });
});

describe('factory abandon refusals', () => {
  test('factory abandon FE-126 with no open run exits 2 and writes no event and no outcome row', async () => {
    const state = setup();
    const events = state.rows('SELECT id FROM events').length;
    const outcomes = state.rows('SELECT id FROM outcomes').length;

    const run = await abandon(state, ['FE-126', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors[0]?.code).toBe('run_not_found');
    expect(state.rows('SELECT id FROM events')).toHaveLength(events);
    expect(state.rows('SELECT id FROM outcomes')).toHaveLength(outcomes);
  });

  test('an unknown --reason is reason_invalid, exit 2, and writes nothing', async () => {
    const state = setup();
    state.arrange('timeout');
    const signal = vi.spyOn(process, 'kill').mockImplementation(() => true);

    const run = await abandon(state, ['FE-123', '--reason', 'nope', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors[0]?.code).toBe('reason_invalid');
    expect(state.status()).toBe('timeout');
    expect(eventsOf(state.fx.reader, 'run-1', 'abandoned')).toHaveLength(0);
    expect(outcomeRows(state)).toHaveLength(0);
    expect(signal.mock.calls.filter((call) => call[1] !== 0)).toEqual([]);
  });
});
