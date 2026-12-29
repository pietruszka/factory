import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { checkCaps } from '../../src/cost/caps.js';
import { parseEnvelope } from '../support/cli-harness.js';
import { MINUTE_MS } from '../support/cost.js';
import { capOf, headOf, pointEnvAt, resumeCli, stoppedRun } from '../support/resume.js';
import {
  cleanupRunStateTest,
  runStateFixture,
  type RunStateFixture,
} from '../support/run-state.js';
import { eventsOf } from '../support/worktree-fixture.js';

const FIVE_HOURS = 5 * 60 * MINUTE_MS;

let previousHome: string | undefined;
let previousFactoryHome: string | undefined;

beforeEach(() => {
  previousHome = process.env.HOME;
  previousFactoryHome = process.env.FACTORY_HOME;
});

afterEach(async () => {
  if (previousHome === undefined) {
    delete process.env.HOME;
  } else {
    process.env.HOME = previousHome;
  }
  if (previousFactoryHome === undefined) {
    delete process.env.FACTORY_HOME;
  } else {
    process.env.FACTORY_HOME = previousFactoryHome;
  }
  await cleanupRunStateTest();
});

/** `run-1` for example-frontend / FE-123, with HOME and FACTORY_HOME pointing at its temp folder. */
function setup(opts: Parameters<typeof runStateFixture>[0] = {}): RunStateFixture {
  const state = runStateFixture(opts);
  pointEnvAt(state);
  return state;
}

const MINUTES_REQUIRED = {
  code: 'minutes_required',
  where: '--minutes',
  message: 'Run run-1 stopped as timeout. Resuming it needs an explicit wall-clock raise. Nothing was started.',
  next: 'Raise the wall-clock cap explicitly, for example: factory resume FE-123 --minutes +15.',
};

describe('wall-clock is time spent in a phase', () => {
  test('a run that never stopped still times out from started_at', () => {
    const state = setup({ run: { cap_usd_effective: 5 } });
    stoppedRun(state, { left: 'building' });
    state.fx.deps.advance(12 * MINUTE_MS);

    const tight = checkCaps({ ...state.context, runId: 'run-1', minutes: 10 });
    expect(tight).toEqual({
      kind: 'timeout',
      spentUsd: 0,
      capMinutes: 10,
      elapsedMs: 12 * MINUTE_MS,
      next: 'The run used 12 min and reached its 10 min wall-clock cap. The worktree is kept. Dollars do not extend minutes. To continue, raise the wall-clock cap explicitly: factory resume FE-123 --minutes +15.',
    });

    const roomy = checkCaps({ ...state.context, runId: 'run-1', minutes: 15 });
    expect(roomy).toMatchObject({ kind: 'within', elapsedMs: 12 * MINUTE_MS });
  });
});

describe('factory resume of a timeout run needs --minutes', () => {
  test('a timeout run resumed without --minutes is refused and nothing is written', async () => {
    const state = setup();
    state.fx.deps.advance(30 * MINUTE_MS);
    stoppedRun(state, { left: 'building', stop: 'timeout' });
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]).toMatchObject(MINUTES_REQUIRED);
    expect(envelope.next_command).toBeNull();
    expect(eventsOf(state.fx.reader, 'run-1', 'resumed')).toEqual([]);
    expect(capOf(state)).toBeNull();
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('timeout');
  });

  test('a timeout run resumed with only --cap +$2 is refused and the dollar cap stays', async () => {
    const state = setup({ run: { cap_usd_effective: 5 } });
    state.fx.deps.advance(30 * MINUTE_MS);
    stoppedRun(state, { left: 'building', stop: 'timeout' });
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', '--cap', '+$2', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]).toMatchObject(MINUTES_REQUIRED);
    expect(capOf(state)).toBe(5);
    expect(eventsOf(state.fx.reader, 'run-1', 'resumed')).toEqual([]);
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('timeout');
  });

  test.each(['15', '+15m', '+15.5', '+0', '+$2'])('a --minutes value of %s is refused', async (value) => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'timeout' });
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', `--minutes=${value}`, '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]).toMatchObject({
      code: 'minutes_invalid',
      where: '--minutes',
      message: `The --minutes value "${value}" is not a plus sign and a whole number of minutes.`,
      next: 'Pass an increment such as --minutes +15.',
    });
    expect(eventsOf(state.fx.reader, 'run-1', 'resumed')).toEqual([]);
    expect(worker.requests).toEqual([]);
  });

  test('a timeout run resumed with --minutes +10 after hours stopped starts with 10 minutes left', async () => {
    const state = setup();
    state.fx.deps.advance(30 * MINUTE_MS);
    stoppedRun(state, { left: 'building', stop: 'timeout' });
    state.fx.deps.advance(FIVE_HOURS);
    const head = headOf(state.worktree);
    const worker = state.scenarioRuntime('build-edit');

    const run = await resumeCli(state, ['FE-123', '--minutes', '+10'], worker);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(worker.requests[0]?.timeoutMs).toBe(10 * MINUTE_MS);
    expect(state.rows("SELECT started_at FROM runs WHERE run_id = 'run-1'")[0]?.started_at).toBe('2026-01-01T10:00:00.000Z');
    const resumed = eventsOf(state.fx.reader, 'run-1', 'resumed');
    expect(resumed).toHaveLength(1);
    expect(Object.keys(resumed[0]?.payload ?? {})).toEqual([
      'from',
      'step',
      'base_commit',
      'cap_usd_effective',
      'processes',
      'minutes_added',
    ]);
    expect(resumed[0]?.payload).toMatchObject({
      from: 'timeout',
      step: null,
      base_commit: head,
      cap_usd_effective: null,
      processes: [],
      minutes_added: 10,
    });
  });

  test('a --minutes raise that is still under the active time is refused', async () => {
    const state = setup();
    state.fx.deps.advance(40 * MINUTE_MS);
    stoppedRun(state, { left: 'building', stop: 'timeout' });
    state.fx.deps.advance(FIVE_HOURS);
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', '--minutes', '+5', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]).toMatchObject({
      code: 'minutes_reached',
      where: '--minutes',
      message:
        'Run run-1 has used 40 min of active time and its wall-clock cap would be 35 min after adding 5 min, so it would stop at once. Nothing was started.',
      next: 'Raise the wall-clock cap explicitly, for example: factory resume FE-123 --minutes +11.',
    });
    expect(eventsOf(state.fx.reader, 'run-1', 'resumed')).toEqual([]);
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('timeout');
  });

  test('a second --minutes raise is added to the minutes already granted', async () => {
    const state = setup();
    state.fx.deps.advance(30 * MINUTE_MS);
    stoppedRun(state, { left: 'building', stop: 'timeout' });
    const first = state.scenarioRuntime('session-id', () => state.fx.deps.advance(10 * MINUTE_MS));

    await resumeCli(state, ['FE-123', '--minutes', '+10'], first);

    expect(first.requests.map((request) => request.stepId)).toEqual(['build']);
    expect(first.requests[0]?.timeoutMs).toBe(10 * MINUTE_MS);
    expect(state.status()).toBe('timeout');

    const second = state.scenarioRuntime('session-id');
    await resumeCli(state, ['FE-123', '--minutes', '+5'], second);

    // Whether `build` runs again depends on how the fake worker ended it.
    if (second.requests.length > 0) expect(second.requests[0]?.timeoutMs).toBe(5 * MINUTE_MS);
    const added = eventsOf(state.fx.reader, 'run-1', 'resumed').map((event) => event.payload?.minutes_added);
    expect(added).toEqual([10, 5]);
  });
});

describe('factory resume --cap and --minutes together', () => {
  test('a budget run resumed with --cap +$2 raises the dollar cap and keeps the active minutes that remain', async () => {
    const state = setup({ run: { cap_usd_effective: 5 } });
    state.fx.deps.advance(20 * MINUTE_MS);
    stoppedRun(state, { left: 'building', stop: 'budget' });
    state.fx.deps.advance(FIVE_HOURS);
    const worker = state.scenarioRuntime('build-edit');

    const run = await resumeCli(state, ['FE-123', '--cap', '+$2'], worker);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(capOf(state)).toBe(7);
    expect(worker.requests[0]?.timeoutMs).toBe(10 * MINUTE_MS);
    const resumed = eventsOf(state.fx.reader, 'run-1', 'resumed');
    expect(resumed[0]?.payload).toMatchObject({ minutes_added: null, cap_usd_effective: 7 });
  });

  test('--approve does not combine with --minutes', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', '--approve', '--minutes', '+15', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]).toMatchObject({
      code: 'invalid_usage',
      message: 'factory resume does not combine --approve or --changes with --from, --cap or --minutes.',
    });
    expect(envelope.next_command).toBe('factory help');
  });
});
