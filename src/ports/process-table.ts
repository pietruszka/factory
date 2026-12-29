import { runCommand, type RunCommand } from './run-command.js';

interface ProcessRecord {
  pid: number;
  command: string;
  startedAt: number;
  /** When the OS says the process started, from `startTime`. With the pid it identifies the process. */
  startTime: string;
}

export interface ProcessTable {
  record(entry: ProcessRecord): void;
  list(): readonly ProcessRecord[];
  /** When the process running as this pid started, as `ps` prints it. Empty when there is none. */
  startTime(pid: number): Promise<string>;
  /** True when the pid is still the process that started at `startTime` (false for a recycled pid). */
  stillMatches(pid: number, startTime: string): Promise<boolean>;
}

export interface FakeProcessTable extends ProcessTable {
  /** Makes the pid report a different start time, as if the OS had recycled it. */
  plantRecycledPid(pid: number, otherStartTime: string): void;
}

export function createFakeProcessTable(): FakeProcessTable {
  const records = new Map<number, ProcessRecord>();
  const recycled = new Map<number, string>();
  return {
    record: (entry) => {
      records.set(entry.pid, entry);
    },
    list: () => [...records.values()],
    startTime: (pid) => Promise.resolve(`start of ${pid}`),
    stillMatches: (pid, startTime) =>
      Promise.resolve((recycled.get(pid) ?? records.get(pid)?.startTime) === startTime),
    plantRecycledPid: (pid, otherStartTime) => {
      recycled.set(pid, otherStartTime);
    },
  };
}

/** `ps` may print a start time one second off on Linux, where it is derived from the boot time. */
const START_TOLERANCE_MS = 1000;

/** The `ps` start time of a pid, in the C locale and UTC. Empty when the pid is gone or a zombie. */
export async function readStartTime(pid: number, run: RunCommand = runCommand): Promise<string> {
  const { stdout, exitCode } = await run('env', ['LC_ALL=C', 'TZ=UTC', 'ps', '-o', 'stat=,lstart=', '-p', String(pid)]);
  const [stat = '', ...start] = stdout.trim().split(/\s+/);
  return exitCode !== 0 || stat.startsWith('Z') ? '' : start.join(' ');
}

/** Process table that asks `ps` when a pid started. */
export function createPosixProcessTable(options: { run?: RunCommand } = {}): ProcessTable {
  const records = new Map<number, ProcessRecord>();
  const startTime = (pid: number): Promise<string> => readStartTime(pid, options.run);
  return {
    record: (entry) => {
      records.set(entry.pid, entry);
    },
    list: () => [...records.values()],
    startTime,
    // An unknown time parses to NaN, which matches nothing.
    stillMatches: async (pid, recorded) =>
      Math.abs(Date.parse(await startTime(pid)) - Date.parse(recorded)) <= START_TOLERANCE_MS,
  };
}
