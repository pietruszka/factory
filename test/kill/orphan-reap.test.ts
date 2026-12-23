import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { killRun, stopRunProcesses } from '../../src/kill/kill-run.js';
import {
  createFakeProcessTable,
  createPosixProcessTable,
  type FakeProcessTable,
  type ProcessTable,
} from '../../src/ports/process-table.js';
import { runCommand, type RunCommand } from '../../src/ports/run-command.js';
import { createPosixSpawner, type Spawner } from '../../src/ports/spawner.js';
import { createWorktree } from '../../src/worktree/create.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { allGone, withClock } from '../support/kill.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { descendantsOf, isAlive, waitFor } from '../support/worker-runtime.js';
import { eventsOf } from '../support/worktree-fixture.js';

const GRACE_MS = 300;
const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'sigterm-orphan.mjs');

/** A process this file started, with the command `ps` showed for it. */
interface TrackedPid {
  pid: number;
  command: string;
}

interface Sent {
  pid: number;
  signal: string | number | undefined;
}

interface KillMock {
  sent: Sent[];
  /** Pids that `process.kill(pid, 0)` reports as gone. */
  dead: Set<number>;
}

interface OrphanSetup {
  spawner: Spawner;
  processTable: ProcessTable;
  root: TrackedPid;
  orphan: TrackedPid;
  /** True once the root stopped matching while the orphan was alive, outside the root's tree. */
  sawOutsideTree: () => boolean;
}

interface ScriptedTree {
  spawner: Spawner;
  processTable: FakeProcessTable;
  mock: KillMock;
}

/** Every real process this file started. Scripted pids are never tracked. */
const tracked: TrackedPid[] = [];

const psField = async (field: string, pid: number): Promise<string> =>
  (await runCommand('ps', ['-o', `${field}=`, '-p', String(pid)])).stdout.trim();

const commandOf = (pid: number): Promise<string> => psField('command', pid);

const ppidOf = async (pid: number): Promise<number> => Number(await psField('ppid', pid));

/** SIGKILL a process this file started, only when its pid still runs the command it was started with. */
async function reapIfMatches({ pid, command }: TrackedPid): Promise<void> {
  if (!(await createPosixProcessTable().stillMatches(pid, command))) return;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already exited.
  }
}

afterEach(async () => {
  try {
    for (const entry of tracked.splice(0)) await reapIfMatches(entry);
  } finally {
    vi.restoreAllMocks();
    await cleanupRunStateTest();
  }
});

/**
 * Starts the worker in `fixtures/sigterm-orphan.mjs` through the real Spawner. The returned table asserts, the
 * first time the root stops matching its command, that the orphan is alive and no longer a descendant of the root.
 */
async function startOrphan(state: RunStateFixture): Promise<OrphanSetup> {
  createWorktree(state.fx.options());
  state.arrange('building');
  const pidFile = join(state.worktree, 'orphan.pid');
  const inner = createPosixProcessTable();
  let root: TrackedPid = { pid: 0, command: '' };
  let orphan: TrackedPid = { pid: 0, command: '' };
  let outside = false;
  const processTable: ProcessTable = {
    ...inner,
    stillMatches: async (pid, command) => {
      const matches = await inner.stillMatches(pid, command);
      if (!matches && pid === root.pid && !outside) {
        expect(isAlive(orphan.pid)).toBe(true);
        expect(await descendantsOf(root.pid)).not.toContain(orphan.pid);
        expect(await ppidOf(orphan.pid)).not.toBe(root.pid);
        outside = true;
      }
      return matches;
    },
  };
  const spawner = createPosixSpawner({ processTable, deps: state.fx.deps });
  const child = await spawner.spawn({ command: process.execPath, args: [FIXTURE, pidFile], cwd: state.worktree });
  root = { pid: child.pid, command: await commandOf(child.pid) };
  tracked.push(root);
  state.fx.log.appendProcess({ run_id: 'run-1', step: 'implement', pid: root.pid, command: root.command });

  await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() !== '');
  const orphanPid = Number(readFileSync(pidFile, 'utf8').trim());
  orphan = { pid: orphanPid, command: await commandOf(orphanPid) };
  tracked.push(orphan);
  expect(await descendantsOf(root.pid)).toContain(orphan.pid);

  return { spawner, processTable, root, orphan, sawOutsideTree: () => outside };
}

describe('a descendant that ignored SIGTERM and was reparented', () => {
  test('killRun reaps a descendant that ignored SIGTERM and was reparented outside the tree', async () => {
    const state = runStateFixture();
    const { spawner, processTable, root, orphan, sawOutsideTree } = await startOrphan(state);
    const before = state.fx.deps.now();

    await withClock(killRun({ run: state.run, spawner, processTable, graceMs: GRACE_MS }), state.fx.deps);

    expect(sawOutsideTree()).toBe(true);
    await allGone([root.pid, orphan.pid]);
    expect(state.fx.deps.now() - before).toBeLessThanOrEqual(GRACE_MS + 100);
    expect(state.status()).toBe('killed');
    expect(existsSync(state.worktree)).toBe(true);
    const killed = eventsOf(state.fx.reader, 'run-1', 'killed');
    expect(killed.map((event) => event.payload)).toEqual([
      { processes: [{ pid: root.pid, term: 'killed', kill: null }] },
    ]);
    const processes = killed[0]?.payload?.processes;
    expect(Array.isArray(processes) ? Object.keys(processes[0] ?? {}) : processes).toEqual(['pid', 'term', 'kill']);
    expect(state.rows('SELECT ended_at FROM processes').map((row) => row.ended_at)).toEqual([expect.any(String)]);
  }, 20_000);

  test('stopRunProcesses reaps that same descendant and does not change the run status', async () => {
    const state = runStateFixture();
    const { spawner, processTable, root, orphan, sawOutsideTree } = await startOrphan(state);
    const before = state.fx.deps.now();

    const stopped = await withClock(
      stopRunProcesses({ ...state.context, runId: 'run-1', spawner, processTable, graceMs: GRACE_MS }),
      state.fx.deps,
    );

    expect(sawOutsideTree()).toBe(true);
    expect(stopped.processes).toEqual([{ pid: root.pid, term: 'killed', kill: null }]);
    expect(state.status()).toBe('building');
    expect(state.rows('SELECT ended_at FROM processes').map((row) => row.ended_at)).toEqual([expect.any(String)]);
    await allGone([root.pid, orphan.pid]);
    expect(state.fx.deps.now() - before).toBeLessThanOrEqual(GRACE_MS + 100);
  }, 20_000);
});

const WORKER_COMMAND = 'example-worker --print';

const TERM_LISTING = [
  '5000 1 5000 example-worker --print',
  '5002 5000 5000 example-worker-child --stay',
  '5003 5000 5000 example-worker-child --stay',
].join('\n');

const KILL_LISTING = [
  '5002 1 5000 example-worker-child --stay',
  '5003 1 5000 other-program',
  '5004 1 5000 example-worker-child --born',
  '4999 1 4999 other-daemon',
].join('\n');

/** What `ps -o pgid=,command= -p <pid>` answers for each scripted pid. */
const FRESH: Readonly<Record<string, string>> = {
  '5002': '5000 example-worker-child --stay',
  '5003': '5000 other-program',
  '5004': '5000 example-worker-child --born',
  '4999': '4999 other-daemon',
};

const FRESH_PREFIX = 'ps -o pgid=,command= -p ';

/**
 * A scripted `ps`. The narrow listing and the first wide listing show the worker tree, the second wide
 * listing shows what is left after the polite stop. `stat` is the answer for `ps -o stat= -p 5000`. Anything else throws.
 */
function scriptedPs(stat: string, extraKillLines: readonly string[]): RunCommand {
  let wideCalls = 0;
  const killListing = [KILL_LISTING, ...extraKillLines].join('\n');
  return async (command, args) => {
    const text = [command, ...args].join(' ');
    if (text === 'ps -A -o pid=,ppid=') return { stdout: TERM_LISTING, exitCode: 0 };
    if (text === 'ps -A -o pid=,ppid=,pgid=,command=') {
      wideCalls += 1;
      return { stdout: wideCalls === 1 ? TERM_LISTING : killListing, exitCode: 0 };
    }
    if (text === 'ps -o stat= -p 5000') return { stdout: `${stat}\n`, exitCode: 0 };
    const fresh = text.startsWith(FRESH_PREFIX) ? FRESH[text.slice(FRESH_PREFIX.length)] : undefined;
    if (fresh !== undefined) return { stdout: `${fresh}\n`, exitCode: 0 };
    throw new Error(`unexpected command: ${text}`);
  };
}

/** Records every signal sent through `process.kill` without sending it; signal 0 reports the pid as alive unless it is dead. */
function installKillMock(): KillMock {
  const sent: Sent[] = [];
  const dead = new Set<number>();
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (signal === 0) {
      if (dead.has(pid)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      return true;
    }
    sent.push({ pid, signal });
    return true;
  });
  return { sent, dead };
}

/** A Spawner over a fake table and the scripted `ps`, after a successful `termTree` of pid 5000. Nothing real is signalled. */
async function termedTree(stat: string, extraKillLines: readonly string[] = []): Promise<ScriptedTree> {
  const mock = installKillMock();
  const processTable = createFakeProcessTable();
  processTable.record({ pid: 5000, command: WORKER_COMMAND, startedAt: 0 });
  const spawner = createPosixSpawner({ processTable, deps: createFakeDeps(), run: scriptedPs(stat, extraKillLines) });

  await expect(spawner.termTree(5000, WORKER_COMMAND)).resolves.toBe('killed');
  expect(mock.sent).toEqual([
    { pid: 5002, signal: 'SIGTERM' },
    { pid: 5003, signal: 'SIGTERM' },
    { pid: 5000, signal: 'SIGTERM' },
  ]);
  mock.sent.length = 0;
  return { spawner, processTable, mock };
}

describe('killTree after termTree, with a scripted ps', () => {
  test('killTree sends no signal when the root pid was recycled after termTree', async () => {
    const { spawner, processTable, mock } = await termedTree('S');
    processTable.plantRecycledPid(5000, 'some-other-program');

    await expect(spawner.killTree(5000, WORKER_COMMAND)).resolves.toBe('pid_reused');

    expect(mock.sent).toEqual([]);
  });

  test('killTree treats a zombie root after termTree as gone and SIGKILLs its process group', async () => {
    const { spawner, processTable, mock } = await termedTree('Z');
    processTable.plantRecycledPid(5000, '(example-worker)');

    await expect(spawner.killTree(5000, WORKER_COMMAND)).resolves.toBe('killed');

    expect(mock.sent).toEqual([
      { pid: 5002, signal: 'SIGKILL' },
      { pid: 5004, signal: 'SIGKILL' },
    ]);
  });

  test('killTree SIGKILLs only the recorded process group when the root is gone', async () => {
    const { spawner, mock } = await termedTree('S');
    mock.dead.add(5000);

    await expect(spawner.killTree(5000, WORKER_COMMAND)).resolves.toBe('killed');

    expect(mock.sent).toEqual([
      { pid: 5002, signal: 'SIGKILL' },
      { pid: 5004, signal: 'SIGKILL' },
    ]);
  });

  test('no signal goes to pid 0 or a negative pid, even when ps lists one in the group', async () => {
    const { spawner, mock } = await termedTree('S', ['0 0 5000 kernel-task', '-7 1 5000 broken-row']);
    mock.dead.add(5000);

    await expect(spawner.termTree(0, WORKER_COMMAND)).resolves.toBe('gone');
    await expect(spawner.killTree(-7, WORKER_COMMAND)).resolves.toBe('gone');
    await expect(spawner.killTree(5000, WORKER_COMMAND)).resolves.toBe('killed');

    expect(mock.sent).toEqual([
      { pid: 5002, signal: 'SIGKILL' },
      { pid: 5004, signal: 'SIGKILL' },
    ]);
    expect(vi.mocked(process.kill).mock.calls.filter(([pid]) => pid < 1)).toEqual([]);
  });
});
