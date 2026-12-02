import { spawn } from 'node:child_process';

/** Exit code reported when the command could not be started (the shell's "not found"). */
const NOT_STARTED = 127;

/** One configured command line, in `cwd`, through the shell. Tests inject a runner and never call this. */
export function runShellCommand(command: string, options: { cwd: string }): Promise<{ exitCode: number }> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: options.cwd, shell: true, stdio: 'ignore' });
    child.on('error', () => resolve({ exitCode: NOT_STARTED }));
    child.on('close', (code) => resolve({ exitCode: code ?? 1 }));
  });
}
