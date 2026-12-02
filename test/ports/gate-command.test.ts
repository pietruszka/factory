import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createSystemDeps } from '../../src/platform/deps.js';
import { createGateCommandRunner } from '../../src/ports/shell-command.js';

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'gate-command-'));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

describe('the production gate runner', () => {
  test('stdout and stderr are one string in arrival order', async () => {
    const run = createGateCommandRunner(createSystemDeps());

    const result = await run(`node -e "process.stdout.write('OUT'); process.stderr.write('ERR')"`, { cwd, timeoutMs: 5000 });

    expect(result).toEqual({ exitCode: 0, output: 'OUTERR', timedOut: false });
  });

  test('a non-zero exit is that exit code', async () => {
    const run = createGateCommandRunner(createSystemDeps());

    const result = await run('node -e "process.exit(1)"', { cwd, timeoutMs: 5000 });

    expect(result.exitCode).toBe(1);
    expect(result.timedOut).toBe(false);
  });

  test('a missing command is exit 127', async () => {
    const run = createGateCommandRunner(createSystemDeps());

    const result = await run('fac75-no-such-command', { cwd, timeoutMs: 5000 });

    expect(result.exitCode).toBe(127);
    expect(result.timedOut).toBe(false);
  });

  test('a command still running at the timeout is killed', async () => {
    const run = createGateCommandRunner(createSystemDeps());

    const result = await run('node -e "setTimeout(() => {}, 30000)"', { cwd, timeoutMs: 200 });

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  });
});
