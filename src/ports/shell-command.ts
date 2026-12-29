import { spawn, type ChildProcess } from 'node:child_process';

import type { GateRunner } from '../gates/gate.js';
import type { Deps } from '../platform/deps.js';
import { trackGroup } from './live-groups.js';
import { readStartTime } from './process-table.js';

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

function killGroup(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) {
    child.kill('SIGKILL');
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/** The production gate runner. stdout and stderr are one string in arrival order. A timeout is SIGKILL of the process group. */
export function createGateCommandRunner(deps: Deps): GateRunner {
  return (command, options) => new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd: options.cwd,
      shell: true,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    trackGroup(child);
    const stdout = child.stdout;
    const stderr = child.stderr;
    if (stdout === null || stderr === null) {
      resolve({ exitCode: NOT_STARTED, output: '', timedOut: false });
      return;
    }
    stdout.setEncoding('utf8');
    stderr.setEncoding('utf8');
    const parts: string[] = [];
    const push = (chunk: string): void => {
      parts.push(chunk);
    };
    stdout.on('data', push);
    stderr.on('data', push);
    let settled = false;
    let timedOut = false;
    const timer = deps.setTimer(() => {
      if (settled) return;
      timedOut = true;
      killGroup(child);
    }, options.timeoutMs);
    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      deps.clearTimer(timer);
      resolve({ exitCode, output: parts.join(''), timedOut });
    };
    const { pid } = child;
    // The result waits for `onStart`, so its process row exists before the caller ends it.
    const started = pid === undefined || options.onStart === undefined
      ? Promise.resolve()
      : readStartTime(pid).then((startTime) => options.onStart?.({ pid, startTime }));
    started.catch((error: Error) => {
      killGroup(child);
      deps.clearTimer(timer);
      reject(error);
    });
    child.on('error', () => finish(NOT_STARTED));
    child.on('close', (code) => void started.then(() => finish(timedOut ? null : (code ?? 1)), () => undefined));
  });
}
