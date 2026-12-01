import { describe, expect, test } from 'vitest';

import { runCommand } from '../../src/ports/run-command.js';

describe('the command runner reports why a process stopped', () => {
  test('a command that cannot start reports error.code ENOENT and exit 127', async () => {
    const result = await runCommand('factory-no-such-command', []);

    expect(result.errorCode).toBe('ENOENT');
    expect(result.exitCode).toBe(127);
    expect(result.stdout).toBe('');
  });

  test('a command that exits keeps its status and stderr', async () => {
    const result = await runCommand(process.execPath, ['-e', 'process.stderr.write("nope"); process.exit(4)']);

    expect(result.exitCode).toBe(4);
    expect(result.stderr).toBe('nope');
    expect(result.errorCode).toBeUndefined();
  });
});
