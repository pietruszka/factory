import { runCommand, type RunCommand } from './run-command.js';

export interface ListenerLookup {
  /** The process listening on `port`, or undefined when none can be named. */
  holder(port: number): Promise<{ pid: number; command: string } | undefined>;
}

/** First `lsof` data row. Columns are COMMAND then PID. */
function holderFromLsof(stdout: string): { pid: number; command: string } | undefined {
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('COMMAND')) continue;
    const [command, pidText] = trimmed.split(/\s+/);
    const pid = Number(pidText);
    if (command === undefined || !Number.isInteger(pid) || pid < 1) continue;
    return { pid, command };
  }
  return undefined;
}

/**
 * Names the listener with `lsof -nP -iTCP:<port> -sTCP:LISTEN`, then `ps` for the command line.
 * A miss, or a tool that is not there, is undefined. Nothing is signalled.
 */
export function createPosixListenerLookup(options: { run?: RunCommand } = {}): ListenerLookup {
  const run = options.run ?? runCommand;
  return {
    holder: async (port) => {
      const listed = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN']);
      if (listed.exitCode !== 0) return undefined;
      const found = holderFromLsof(listed.stdout);
      if (found === undefined) return undefined;
      const ps = await run('ps', ['-o', 'command=', '-p', String(found.pid)]);
      const command = ps.exitCode === 0 ? ps.stdout.trim() : '';
      return { pid: found.pid, command: command === '' ? found.command : command };
    },
  };
}
