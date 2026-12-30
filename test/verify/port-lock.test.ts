import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { openBudget } from '../../src/cost/budget.js';
import { withPort } from '../../src/verify/port-lock.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

/** A verifying run. Each wait of the lock moves the clock by `ms`, after `onWait`. */
function setup(ms = 500, onWait: () => void = () => undefined) {
  const state = runStateFixture();
  state.arrange('verifying');
  let waits = 0;
  state.fx.deps.sleep = async () => {
    waits++;
    onWait();
    state.fx.deps.advance(ms);
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const budget = openBudget(state.run, { rateTable: {}, minutes: 30, expectedUsage: [] });
  const hold = <T>(body: () => Promise<T>, port = 5173) => withPort(state.run, { port, budget, step: 'verify-1', code: 'verify' }, body);
  return { state, hold, waits: () => waits };
}

/** Holds the port until `free` is called. */
function holder(hold: ReturnType<typeof setup>['hold']) {
  let free = (): void => undefined;
  const done = hold(() => new Promise<void>((resolve) => { free = resolve; }));
  return { done, free: () => { free(); } };
}

describe('withPort', () => {
  test('two users of one port never run at once', async () => {
    const { hold } = setup();
    let running = 0;
    let most = 0;
    const body = async (): Promise<void> => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running--;
    };

    await Promise.all([hold(body), hold(body), hold(body)]);

    expect(most).toBe(1);
  });

  test('another port does not wait', async () => {
    const { hold, waits } = setup();
    const first = holder(hold);

    await hold(() => Promise.resolve(), 5174);

    expect(waits()).toBe(0);
    first.free();
    await first.done;
  });

  test('a failed body frees the port', async () => {
    const { hold } = setup();

    await expect(hold(() => Promise.reject(new Error('no Chrome')))).rejects.toThrow('no Chrome');

    await expect(hold(() => Promise.resolve('ran'))).resolves.toBe('ran');
  });

  test('a kill ends the wait and the body does not run', async () => {
    let waited = (): void => undefined;
    const { state, hold } = setup(500, () => { waited(); });
    waited = () => { state.arrange('killed'); };
    const first = holder(hold);
    let ran = false;

    await expect(hold(() => { ran = true; return Promise.resolve(); })).rejects.toMatchObject({ code: 'run_killed' });

    expect(ran).toBe(false);
    first.free();
    await first.done;
  });

  test('the wall-clock cap of the run ends the wait as timeout', async () => {
    const { state, hold } = setup(20 * 60_000);
    const first = holder(hold);

    await expect(hold(() => Promise.resolve())).rejects.toMatchObject({ code: 'verify_stopped', message: expect.stringContaining('waiting for another run to free port 5173') as string });

    expect(state.status()).toBe('timeout');
    first.free();
    await first.done;
  });

  test('a process that died with the port no longer holds it', async () => {
    const { state, hold, waits } = setup();
    const folder = join(state.fx.sb.home, 'cache', 'ports');
    mkdirSync(folder, { recursive: true });
    const script = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.exec('BEGIN EXCLUSIVE'); console.log('held'); setInterval(() => db, 1000);`;
    const child = spawn(process.execPath, ['-e', script, join(folder, '5173.lock')], { stdio: ['ignore', 'pipe', 'ignore'] });
    await once(child.stdout, 'data');

    const waiting = hold(() => Promise.resolve('ran'));
    await expect.poll(waits).toBeGreaterThan(0);
    child.kill('SIGKILL');

    await expect(waiting).resolves.toBe('ran');
  });
});
