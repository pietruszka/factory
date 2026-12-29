import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { transition } from '../../src/run-state/transition.js';
import { parseEnvelope } from '../support/cli-harness.js';
import { cleanupRunStateTest, putFile, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import {
  capOf,
  pointEnvAt,
  resumeCli,
  resumeCliDefault,
  seedCost,
  startedSteps,
  stoppedRun,
} from '../support/resume.js';
import { eventsOf } from '../support/worktree-fixture.js';
import { makeTempHome } from '../support/temp-home.js';
import { makeWorkRepo } from '../support/work-repo.js';

let previousFactoryHome: string | undefined;

beforeEach(() => {
  previousFactoryHome = process.env.FACTORY_HOME;
});

afterEach(async () => {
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

describe('factory resume FE-123', () => {
  test('factory resume FE-123 --from verify enters verifying and does not run the build or the gates', async () => {
    const state = setup();
    stoppedRun(state, { left: 'gating', stop: 'killed', steps: [{ step: 'build', status: 'done' }] });
    putFile(state.worktree, 'src/app.ts', 'export const app = 2;\n');
    const worker = state.scenarioRuntime('build-edit');
    const gates: string[] = [];

    const run = await resumeCli(state, ['FE-123', '--from', 'verify'], worker, {
      gateRun: (command) => {
        gates.push(command);
        return Promise.resolve({ exitCode: 0, output: '', timedOut: false });
      },
    });

    expect(run.exitCode, run.stderr).toBe(0);
    expect(gates).toEqual([]);
    expect(startedSteps(worker)).toEqual([]);
    expect(state.status()).toBe('passed');
  });

  test('an unknown --from step is refused with exit 2 and nothing is started', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', '--from', 'no-such-step', '--json'], worker);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(parseEnvelope(run).errors[0]?.message).toContain('no-such-step');
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('killed');
  });
});

describe('factory resume refusals', () => {
  test('a missing ticket is refused with exit 2 and a message about the ticket', async () => {
    const state = setup();

    const run = await resumeCliDefault([], state.fx.repo.path);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(run.stderr.toLowerCase()).toContain('ticket');
  });

  test('a ticket that is not a slug is refused with exit 2 and a message about the ticket', async () => {
    const state = setup();

    const run = await resumeCliDefault(['../FE-123'], state.fx.repo.path);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(run.stderr.toLowerCase()).toContain('ticket');
  });

  test('a ticket with no run in this checkout is refused as run_not_found with exit 2 and nothing is started', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-999', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]?.code).toBe('run_not_found');
    expect(envelope.errors[0]?.next).toBeTruthy();
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('killed');
  });

  test('a checkout that no repo config matches is refused as repo_config_missing with exit 2', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    const other = makeWorkRepo(join(state.fx.sb.tmp, 'work', 'example-other'));

    const run = await resumeCliDefault(['FE-123', '--json'], other.path);

    expect(run.exitCode, run.stderr).toBe(2);
    expect(parseEnvelope(run).errors[0]?.code).toBe('repo_config_missing');
  });

  test('a folder that is not a git checkout is refused with exit 2, naming the folder and a next action', async () => {
    const state = setup();
    stoppedRun(state, { left: 'building', stop: 'killed' });
    const plain = makeTempHome();

    const run = await resumeCliDefault(['FE-123', '--json'], plain);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]?.message).toContain(plain);
    expect(envelope.errors[0]?.next).toBeTruthy();
  });

  test.each(['passed', 'refused', 'breach'] as const)(
    'a run that is %s cannot be resumed: exit 2, the message names the status, nothing is started and the status is unchanged',
    async (stop) => {
      const state = setup();
      stoppedRun(state, { left: 'building', stop });
      const worker = state.scenarioRuntime('session-id');

      const run = await resumeCli(state, ['FE-123', '--json'], worker);

      const envelope = parseEnvelope(run);
      expect(run.exitCode, run.stderr).toBe(2);
      expect(envelope.errors[0]?.code).not.toBe('internal_error');
      expect(envelope.errors[0]?.message).toContain(stop);
      expect(envelope.errors[0]?.next).toBeTruthy();
      expect(worker.requests).toEqual([]);
      expect(state.status()).toBe(stop);
    },
  );
});

describe('factory resume of a run that never planned', () => {
  test('factory resume FE-123 on a routing run does not ask for a build approval', async () => {
    const state = setup();
    state.arrange('routing');
    const worker = state.scenarioRuntime('hang');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]?.code).toBe('plan_not_started');
    expect(envelope.message).not.toContain('cannot start building');
    expect(envelope.errors[0]?.next).toContain('factory abandon FE-123');
    expect(envelope.errors[0]?.next).toContain('factory plan FE-123');
    expect(state.status()).toBe('routing');
    expect(eventsOf(state.fx.reader, 'run-1', 'resumed')).toEqual([]);
  });

  test('factory resume FE-123 on a config_drift stop that left routing names abandon, not approval_missing', async () => {
    const state = setup();
    state.arrange('routing');
    transition(state.context, 'run-1', 'config_drift');
    const worker = state.scenarioRuntime('hang');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]?.code).toBe('plan_not_started');
    expect(envelope.errors[0]?.code).not.toBe('approval_missing');
    expect(envelope.errors[0]?.next).toContain('factory abandon FE-123');
    expect(envelope.errors[0]?.next).toContain('factory plan FE-123');
    expect(state.status()).toBe('config_drift');
    expect(eventsOf(state.fx.reader, 'run-1', 'resumed')).toEqual([]);
  });
});

describe('factory resume --cap', () => {
  test('factory resume FE-123 --cap +$2 raises cap_usd_effective by 2 and does not raise it when --cap is omitted', async () => {
    const state = setup({ run: { cap_usd_effective: 5 } });
    stoppedRun(state, { left: 'building', stop: 'killed' });

    // Without --cap the cap stays as it was; this attempt fails, so the run stops and can be resumed again.
    await resumeCli(state, ['FE-123'], state.scenarioRuntime('fail'));
    expect(capOf(state)).toBe(5);
    expect(state.status()).toBe('needs_human');

    const run = await resumeCli(state, ['FE-123', '--cap', '+$2'], state.scenarioRuntime('build-edit'));

    expect(run.exitCode, run.stderr).toBe(0);
    expect(capOf(state)).toBe(7);
  });

  test.each(['2', '$2', '-$2', '+$x'])(
    'a --cap value of %s is not a plus sign and a dollar amount: it is refused with exit 2 and the cap is unchanged',
    async (value) => {
      const state = setup({ run: { cap_usd_effective: 5 } });
      stoppedRun(state, { left: 'building', stop: 'killed' });
      const worker = state.scenarioRuntime('session-id');

      const run = await resumeCli(state, ['FE-123', `--cap=${value}`], worker);

      expect(run.exitCode, run.stderr).toBe(2);
      expect(capOf(state)).toBe(5);
      expect(worker.requests).toEqual([]);
    },
  );

  test('factory resume FE-123 --cap +$0.10 refuses cap_reached when $5.45 was spent against a $5.00 cap and starts nothing', async () => {
    const state = setup({ run: { cap_usd_effective: 5 } });
    stoppedRun(state, { left: 'building', stop: 'budget', steps: [{ step: 'implement', status: 'failed' }] });
    seedCost(state, 'implement', 1, 5.45);
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', '--cap', '+$0.10', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]).toMatchObject({
      code: 'cap_reached',
      where: 'cap_usd_effective',
      message:
        'Run run-1 has spent $5.45 and its dollar cap is $5.10 after adding $0.10, so it would stop at once. Nothing was started.',
      next: "Raise the cap explicitly, for example: factory resume FE-123 --cap '+$2'.",
    });
    expect(eventsOf(state.fx.reader, 'run-1', 'resumed')).toEqual([]);
    expect(worker.requests).toEqual([]);
    expect(capOf(state)).toBe(5);
    expect(state.status()).toBe('budget');
  });

  test('the hint after a refused --cap +$3 on a $5 cap with $10 spent names an amount that is accepted', async () => {
    const state = setup({ run: { cap_usd_effective: 5 } });
    stoppedRun(state, { left: 'building', stop: 'budget' });
    seedCost(state, 'build', 1, 10);
    const short = await resumeCli(state, ['FE-123', '--cap', '+$3', '--json'], state.scenarioRuntime('build-edit'));
    const hint = /--cap '([^']*)'/.exec(parseEnvelope(short).errors[0]?.next ?? '')?.[1] ?? '';
    expect(hint).toBe('+$6');

    const run = await resumeCli(state, ['FE-123', '--cap', hint], state.scenarioRuntime('session-edit'));

    expect(run.stderr).not.toContain('dollar cap');
    expect(capOf(state)).toBe(11);
  });

  test('when the dollar cap is already reached and --cap is omitted, resume refuses and names the amount spent', async () => {
    const state = setup({ run: { cap_usd_effective: 2.5 } });
    stoppedRun(state, { left: 'building', stop: 'budget', steps: [{ step: 'implement', status: 'failed' }] });
    seedCost(state, 'implement', 1, 1.25);
    seedCost(state, 'implement', 2, 1.75);
    const worker = state.scenarioRuntime('session-id');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]?.message).toContain('$3.00');
    expect(envelope.errors[0]?.next).toContain('--cap');
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('budget');
    expect(capOf(state)).toBe(2.5);
  });

  test('the --cap example in the error, pasted into a POSIX shell, is accepted', async () => {
    const state = setup();
    const bad = await resumeCli(state, ['FE-123', '--cap=+', '--json'], state.scenarioRuntime('session-id'));
    const next = parseEnvelope(bad).errors[0]?.next ?? '';
    expect(next).toContain("--cap '+$2'");
    const quoted = /--cap ('[^']*')/.exec(next)?.[1];
    const printed = execFileSync('sh', ['-c', `printf %s ${quoted}`], { encoding: 'utf8' });
    expect(printed).toBe('+$2');

    stoppedRun(state, { left: 'building', stop: 'killed' });
    const again = await resumeCli(state, ['FE-123', '--cap', printed, '--json'], state.scenarioRuntime('session-id'));

    expect(parseEnvelope(again).errors[0]?.code).not.toBe('cap_invalid');
  });
});
