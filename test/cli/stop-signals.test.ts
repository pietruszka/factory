import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { expect, test } from 'vitest';

import { isAlive, waitFor } from '../support/worker-runtime.js';

const CHILD = join(import.meta.dirname, '..', 'support', 'signal-child.ts');

test.each([
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const)('%s kills the process groups of the worker, the gate and a background process, then factory exits %i', async (signal, code) => {
  const factory = spawn(process.execPath, ['--import', 'tsx', CHILD], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(factory, 'exit');
  let groups: number[] = [];
  try {
    const [line] = (await once(factory.stdout, 'data')) as [Buffer];
    groups = JSON.parse(line.toString()) as number[];
    expect(groups.map((pid) => isAlive(-pid))).toEqual([true, true, true]);

    factory.kill(signal);

    expect(await exited).toEqual([code, null]);
    await waitFor(() => groups.every((pid) => !isAlive(-pid)));
  } finally {
    factory.kill('SIGKILL');
    for (const pid of groups) if (isAlive(-pid)) process.kill(-pid, 'SIGKILL');
  }
}, 20_000);

test('a background process does not keep the command running and stays when it ends', async () => {
  const factory = spawn(process.execPath, ['--import', 'tsx', CHILD, 'background'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(factory, 'close');
  const [line] = (await once(factory.stdout, 'data')) as [Buffer];
  const [pid = 0] = JSON.parse(line.toString()) as number[];
  try {
    expect(await closed).toEqual([0, null]);
    expect(isAlive(pid)).toBe(true);
  } finally {
    process.kill(-pid, 'SIGKILL');
  }
}, 20_000);
