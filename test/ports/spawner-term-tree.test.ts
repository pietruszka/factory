import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  createFakeProcessTable,
  createPosixProcessTable,
  type FakeProcessTable,
  type ProcessTable,
} from '../../src/ports/process-table.js';
import type { RunCommand } from '../../src/ports/run-command.js';
import { createPosixSpawner, type SpawnRequest, type Spawner } from '../../src/ports/spawner.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { descendantsOf, isAlive, waitFor } from '../support/worker-runtime.js';

/** Bound for reaping a sleeper this file started. Not a test timeout. */
const REAP_MS = 3_000;

interface TrackedSpawn {
  pid: number;
  startTime: string;
  spawner: Spawner;
}

/** Real processes this file started. Fake pids from the scripted `ps` tree are not tracked. */
const tracked: TrackedSpawn[] = [];

const signalPid = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(pid, signal);
  } catch {
    // Already exited.
  }
};

/** SIGKILL every sleeper this file still owns, then wait until those pids are gone. */
async function reapTracked(): Promise<void> {
  const pending = tracked.splice(0);
  const failed: TrackedSpawn[] = [];
  let error: unknown;
  for (const entry of pending) {
    try {
      if (!isAlive(entry.pid)) continue;
      const descendants = await descendantsOf(entry.pid);
      const result = await entry.spawner.killTree(entry.pid, entry.startTime);
      if (result === 'killed') {
        for (const pid of [...descendants].reverse()) signalPid(pid, 'SIGKILL');
        signalPid(entry.pid, 'SIGKILL');
        await waitFor(() => [entry.pid, ...descendants].every((pid) => !isAlive(pid)), REAP_MS);
      }
    } catch (caught) {
      failed.push(entry);
      error ??= caught;
    }
  }
  tracked.push(...failed);
  if (error !== undefined) throw error;
}

async function trackSpawn(spawner: Spawner, request: SpawnRequest) {
  const child = await spawner.spawn({ ...request, cwd: request.cwd ?? makeTempHome() });
  tracked.push({ pid: child.pid, startTime: child.startTime, spawner });
  return child;
}

afterEach(async () => {
  vi.restoreAllMocks();
  try {
    await reapTracked();
  } finally {
    cleanupTempHomes();
  }
});

const COMMAND = 'example-worker --print';
const OTHER_START = 'Thu Jan 1 00:00:00 2026';

/** `ps -A -o pid=,ppid=` text for a root (5000) with children 5001 and 5003, and a grandchild 5002 under 5001. */
const PS_TREE = ['5000 1', '5001 5000', '5002 5001', '5003 5000'].join('\n');

const fakePs: RunCommand = async () => ({ stdout: PS_TREE, exitCode: 0 });

/** Records every signal sent through `process.kill` without sending it; signal 0 reports the pid as alive. */
function interceptSignals(): Array<{ pid: number; signal: string | number | undefined }> {
  const sent: Array<{ pid: number; signal: string | number | undefined }> = [];
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (signal !== 0) sent.push({ pid, signal });
    return true;
  });
  return sent;
}

/** A macOS Spawner over a fake process table and a fake `ps`, so the tree is made of pids nobody owns. */
function treeSetup(wrap: (table: FakeProcessTable) => ProcessTable = (table) => table) {
  const processTable = createFakeProcessTable();
  processTable.record({ pid: 5000, command: COMMAND, startedAt: 0, startTime: 'start of 5000' });
  const spawner = createPosixSpawner({ processTable: wrap(processTable), deps: createFakeDeps(), run: fakePs });
  return { spawner, processTable };
}

describe('termTree and killTree walk the tree children first', () => {
  test('termTree sends SIGTERM to the deepest descendant first and the parent last, and killTree sends SIGKILL in the same order', async () => {
    const sent = interceptSignals();
    const { spawner } = treeSetup();

    await expect(spawner.termTree(5000, 'start of 5000')).resolves.toBe('killed');
    expect(sent).toEqual([
      { pid: 5002, signal: 'SIGTERM' },
      { pid: 5001, signal: 'SIGTERM' },
      { pid: 5003, signal: 'SIGTERM' },
      { pid: 5000, signal: 'SIGTERM' },
    ]);

    sent.length = 0;
    await expect(spawner.killTree(5000, 'start of 5000')).resolves.toBe('killed');
    expect(sent).toEqual([
      { pid: 5002, signal: 'SIGKILL' },
      { pid: 5001, signal: 'SIGKILL' },
      { pid: 5003, signal: 'SIGKILL' },
      { pid: 5000, signal: 'SIGKILL' },
    ]);
  });
});

describe('the macOS termTree', () => {
  const sleeper = async () => {
    const spawner = createPosixSpawner({ processTable: createPosixProcessTable(), deps: createFakeDeps() });
    const child = await trackSpawn(spawner, { command: '/bin/sleep', args: ['30'] });
    return { spawner, child };
  };

  test('stops a running child that still matches its start time with SIGTERM, not SIGKILL', async () => {
    const { spawner, child } = await sleeper();

    await expect(spawner.termTree(child.pid, child.startTime)).resolves.toBe('killed');

    await expect(child.exit).resolves.toEqual({ code: null, signal: 'SIGTERM' });
  });

  test('reports a child that already exited as gone', async () => {
    const spawner = createPosixSpawner({ processTable: createPosixProcessTable(), deps: createFakeDeps() });
    const child = await trackSpawn(spawner, { command: '/usr/bin/true', args: [] });
    await child.exit;

    await expect(spawner.termTree(child.pid, child.startTime)).resolves.toBe('gone');
  });

  test('a timed-out or failed term-tree sleeper is reaped', async () => {
    const { child } = await sleeper();
    const descendants = await descendantsOf(child.pid);
    expect(isAlive(child.pid)).toBe(true);

    // The body stops here, as a timeout or a throw would, and the shared reap runs in this test.
    await reapTracked();

    expect(isAlive(child.pid)).toBe(false);
    expect(descendants.every((pid) => !isAlive(pid))).toBe(true);
  });

  test('when the recorded pid no longer matches the recorded start time, termTree and killTree return pid_reused and the fake or macOS spawner sends no signal', async () => {
    const { spawner, child } = await sleeper();

    const term = await spawner.termTree(child.pid, OTHER_START);
    const kill = await spawner.killTree(child.pid, OTHER_START);

    expect({ term, kill }).toEqual({ term: 'pid_reused', kill: 'pid_reused' });
    expect(isAlive(child.pid)).toBe(true);
    // The child is still ours: stop it with its real start time.
    await expect(spawner.killTree(child.pid, child.startTime)).resolves.toBe('killed');
    await child.exit;
  });

  test('a recycled pid in the fake process table gets no signal from termTree or killTree', async () => {
    const sent = interceptSignals();
    const { spawner, processTable } = treeSetup();
    processTable.plantRecycledPid(5000, OTHER_START);

    const term = await spawner.termTree(5000, 'start of 5000');
    const kill = await spawner.killTree(5000, 'start of 5000');

    expect({ term, kill }).toEqual({ term: 'pid_reused', kill: 'pid_reused' });
    expect(sent).toEqual([]);
  });

  test('the macOS termTree, like killTree, asks ProcessTable.stillMatches before signalling and refuses a pid whose start time no longer matches', async () => {
    const order: string[] = [];
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (signal !== 0) order.push(`${String(signal)} ${pid}`);
      return true;
    });
    const { spawner, processTable } = treeSetup((inner) => ({
      ...inner,
      stillMatches: async (pid, startTime) => {
        order.push(`stillMatches ${pid} ${startTime}`);
        return inner.stillMatches(pid, startTime);
      },
    }));

    const matching = await spawner.termTree(5000, 'start of 5000');
    expect(matching).toBe('killed');
    expect(order.slice(0, 2)).toEqual([`stillMatches 5000 start of 5000`, 'SIGTERM 5002']);

    order.length = 0;
    processTable.plantRecycledPid(5000, OTHER_START);
    await expect(spawner.termTree(5000, 'start of 5000')).resolves.toBe('pid_reused');
    expect(order).toEqual([`stillMatches 5000 start of 5000`]);
  });
});
