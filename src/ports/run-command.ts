import { spawn } from 'node:child_process';

import { jsonText } from '../platform/json.js';

/** What one command wrote, and why it stopped. `errorCode` is set only when it never started. */
export interface CommandResult {
  stdout: string;
  /** Present when stderr was captured. Older fakes omit it. */
  stderr?: string;
  exitCode: number;
  /** Node's `error.code` when the process did not start, for example `ENOENT` or `EACCES`. */
  errorCode?: string;
}

/** Runs one command with an optional stdin text. Injected so tests never reach the real tools. */
export type RunCommand = (command: string, args: readonly string[], input?: string) => Promise<CommandResult>;

/** Exit code reported when the command could not be started (the shell's "not found"). */
const NOT_STARTED = 127;

/** The real runner: fixed argument list, no shell. Default tests inject a fake instead. */
export const runCommand: RunCommand = (command, args, input) =>
  new Promise((resolve) => {
    const child = spawn(command, [...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const out = child.stdout;
    const err = child.stderr;
    if (out) {
      out.setEncoding('utf8');
      out.on('data', (chunk: string) => {
        stdout += chunk;
      });
    }
    if (err) {
      err.setEncoding('utf8');
      err.on('data', (chunk: string) => {
        stderr += chunk;
      });
    }
    child.on('error', (error: NodeJS.ErrnoException) => {
      const result: CommandResult = { stdout: '', stderr: '', exitCode: NOT_STARTED };
      const code = jsonText.safeParse(error.code);
      if (code.success) result.errorCode = code.data;
      resolve(result);
    });
    child.on('close', (code) => resolve({ stdout, stderr, exitCode: code ?? 1 }));
    // A command that exits before reading stdin makes the write fail; its exit code still tells.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input ?? '');
  });
