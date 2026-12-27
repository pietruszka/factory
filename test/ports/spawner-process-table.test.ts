import { afterEach, describe, expect, test } from 'vitest';

import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeProcessTable, createPosixProcessTable } from '../../src/ports/process-table.js';
import { createMacosPlatform } from '../../src/ports/platform.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { descendantsOf, waitFor } from '../support/worker-runtime.js';

afterEach(cleanupTempHomes);

describe('a fake ProcessTable', () => {
  test('can report that a recorded pid no longer matches its command', async () => {
    const table = createFakeProcessTable();
    table.record({ pid: 4242, command: 'example-worker --print', startedAt: 1000 });

    await expect(table.stillMatches(4242, 'example-worker --print')).resolves.toBe(true);
    table.plantRecycledPid(4242, 'some-other-program');

    await expect(table.stillMatches(4242, 'example-worker --print')).resolves.toBe(false);
    expect(table.list()).toEqual([{ pid: 4242, command: 'example-worker --print', startedAt: 1000 }]);
  });
});

describe('posix stillMatches folds newlines the way ps does', () => {
  const command = 'cursor-agent --print line one\nline two';
  const ps = (stdout: string, exitCode: number) =>
    createPosixProcessTable({
      run: async () => ({ stdout, stderr: '', exitCode }),
    });

  test('a live pid whose ps output has spaces where the recorded command has newlines still matches', async () => {
    await expect(ps('cursor-agent --print line one line two\n', 0).stillMatches(4242, command)).resolves.toBe(true);
  });

  test('a live pid whose macOS ps output has \\012 where the recorded command has newlines still matches', async () => {
    await expect(ps('cursor-agent --print line one\\012line two\n', 0).stillMatches(4242, command)).resolves.toBe(true);
  });

  test('a one-line command still matches the ps line', async () => {
    await expect(ps('cursor-agent --print\n', 0).stillMatches(4242, 'cursor-agent --print')).resolves.toBe(true);
  });

  test('a different command does not match', async () => {
    await expect(ps('sleep 100\n', 0).stillMatches(4242, command)).resolves.toBe(false);
  });

  test('a pid ps cannot see does not match', async () => {
    await expect(ps('', 1).stillMatches(4242, command)).resolves.toBe(false);
  });
});

describe('the macOS Spawner and ProcessTable', () => {
  test('exist and are testable without starting a real worker CLI', async () => {
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps: createFakeDeps({ start: 5000 }) });

    const child = await spawner.spawn({ command: '/usr/bin/true', args: [], cwd: makeTempHome() });
    const result = await child.exit;

    expect(child.pid).toBeGreaterThan(0);
    expect(result).toEqual({ code: 0, signal: null });
    expect(processTable.list()).toEqual([
      { pid: child.pid, command: '/usr/bin/true', startedAt: 5000 },
    ]);
  });
});

describe('the macOS Spawner environment and output', () => {
  test('forwards the request env to the child and captures its stdout and stderr', async () => {
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps: createFakeDeps() });
    const cwd = makeTempHome();

    const child = await spawner.spawn({
      command: '/usr/bin/env',
      args: [],
      cwd,
      env: { PWD: cwd, EXAMPLE_FLAG: '1' },
    });
    const output = await child.output;

    expect(output?.stdout.split('\n')).toEqual(expect.arrayContaining([`PWD=${cwd}`, 'EXAMPLE_FLAG=1']));
    expect(output?.stderr).toBe('');
  });
});

describe('the macOS Spawner killTree', () => {
  const setup = () => {
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps: createFakeDeps() });
    return { processTable, spawner };
  };

  test('kills a running child whose pid still matches its command', async () => {
    const { spawner } = setup();
    const child = await spawner.spawn({ command: '/bin/sleep', args: ['30'] });

    await expect(spawner.killTree(child.pid, '/bin/sleep 30')).resolves.toBe('killed');

    await expect(child.exit).resolves.toEqual({ code: null, signal: 'SIGKILL' });
  });

  test('kills a multi-line shell command and the server it started', async () => {
    const { spawner } = setup();
    const child = await spawner.spawn({ command: 'sh', args: ['-c', 'sleep 30\nexit $?'] });
    // killTree lists the tree once, so the shell has to have started its sleep.
    await waitFor(async () => (await descendantsOf(child.pid)).length === 1, 4_000);

    await expect(spawner.killTree(child.pid, 'sh -c sleep 30\nexit $?')).resolves.toBe('killed');

    // `output` settles only once the sleep has closed the pipes too.
    await expect(child.output).resolves.toEqual({ stdout: '', stderr: '' });
  });

  test('leaves a pid alone when it no longer matches the command, as after pid reuse', async () => {
    const { spawner } = setup();
    const child = await spawner.spawn({ command: '/bin/sleep', args: ['30'] });

    await expect(spawner.killTree(child.pid, 'some-other-program')).resolves.toBe('pid_reused');

    await expect(spawner.killTree(child.pid, '/bin/sleep 30')).resolves.toBe('killed');
    await child.exit;
  });

  test('reports a child that already exited as gone', async () => {
    const { spawner } = setup();
    const child = await spawner.spawn({ command: '/usr/bin/true', args: [] });
    await child.exit;

    await expect(spawner.killTree(child.pid, '/usr/bin/true')).resolves.toBe('gone');
  });
});

describe('the macOS Platform with an injected command runner', () => {
  test('reads a keychain item with security find-generic-password and never starts the real tool', async () => {
    const seen: Array<{ command: string; args: readonly string[] }> = [];
    const platform = createMacosPlatform({
      run: async (command, args) => {
        seen.push({ command, args });
        return { stdout: 'ghp_EXAMPLE_NOT_A_REAL_TOKEN\n', exitCode: 0 };
      },
    });

    await expect(platform.keychain.get('example-item')).resolves.toBe('ghp_EXAMPLE_NOT_A_REAL_TOKEN');
    expect(seen).toEqual([
      {
        command: 'security',
        args: ['find-generic-password', '-w', '-s', 'example-item'],
      },
    ]);
  });

  test('writes the clipboard through pbcopy with the text on stdin', async () => {
    const seen: Array<{ command: string; input: string | undefined }> = [];
    const platform = createMacosPlatform({
      run: async (command, _args, input) => {
        seen.push({ command, input });
        return { stdout: '', exitCode: 0 };
      },
    });

    await platform.clipboard.write('example text');

    expect(seen).toEqual([{ command: 'pbcopy', input: 'example text' }]);
  });
});
