import { spawn } from 'node:child_process';

import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import { trackGroup } from './live-groups.js';
import type { ProcessTable } from './process-table.js';
import { runCommand, type CommandResult, type RunCommand } from './run-command.js';

export interface SpawnRequest {
  command: string;
  args: readonly string[];
  cwd?: string;
  /** Added to the parent's environment for the child; a key given here wins. */
  env?: Readonly<Record<string, string>>;
  /** Called with each stdout or stderr chunk as it arrives. The buffer still joins the same strings. */
  onChunk?: (stream: 'stdout' | 'stderr', text: string) => void;
  /** The child outlives this command and its output is dropped. A signal that stops this command still stops it too. */
  background?: boolean;
}

interface SpawnedProcess {
  pid: number;
  /** `ProcessTable.startTime` of the child. `killTree` and `termTree` take it. */
  startTime: string;
  exit: Promise<{ code: number | null; signal: string | null }>;
  /** Everything the child wrote to stdout and stderr, once both pipes closed. Absent when not captured. */
  output?: Promise<{ stdout: string; stderr: string }>;
}

export interface Spawner {
  /** Starts a child in its own process group and records it in the process table. */
  spawn(request: SpawnRequest): Promise<SpawnedProcess>;
  /**
   * Kills children first, then the parent, only when the pid is still the process that started at `startTime`. After a successful
   * `termTree` for this pid, a gone pid's process group is SIGKILL'd too.
   */
  killTree(pid: number, startTime: string): Promise<'killed' | 'pid_reused' | 'gone'>;
  /** Polite stop: SIGTERM, with the same children-first walk and pid check as `killTree`. */
  termTree(pid: number, startTime: string): Promise<'killed' | 'pid_reused' | 'gone'>;
}

export interface FakeSpawner extends Spawner {
  readonly requests: readonly SpawnRequest[];
  readonly kills: ReadonlyArray<{ pid: number; startTime: string }>;
  readonly terms: ReadonlyArray<{ pid: number; startTime: string }>;
}

/** The command text recorded in the process table: the program and its arguments. */
const commandLine = (request: SpawnRequest): string => [request.command, ...request.args].join(' ');

interface FakeChunk {
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface FakeSpawnReply {
  stdout?: string;
  stderr?: string;
  code?: number;
  /** Delivered to `onChunk` in order and joined into stdout and stderr. Wins over `stdout` and `stderr`. */
  chunks?: readonly FakeChunk[];
}

/** A child left open by `createFakeSpawner({ open: true })`. `exit` stays pending until `finish`. */
interface OpenChild {
  push(stream: 'stdout' | 'stderr', text: string): void;
  finish(result?: { code?: number | null; signal?: string | null }): void;
}

export interface OpenFakeSpawner extends FakeSpawner {
  readonly openChildren: OpenChild[];
}

const joined = (chunks: readonly FakeChunk[], stream: 'stdout' | 'stderr'): string => {
  let text = '';
  for (const chunk of chunks) {
    if (chunk.stream === stream) text += chunk.text;
  }
  return text;
};

/**
 * A Spawner that starts nothing: it records requests and hands out ascending pids.
 * `reply` scripts what each child wrote and its exit code; the default is silent success.
 * `open: true` pushes a child onto `openChildren` and leaves `exit` pending until `finish`.
 */
export function createFakeSpawner(options: { reply?: (request: SpawnRequest) => FakeSpawnReply; open?: boolean } = {}): OpenFakeSpawner {
  const requests: SpawnRequest[] = [];
  const kills: Array<{ pid: number; startTime: string }> = [];
  const terms: Array<{ pid: number; startTime: string }> = [];
  const openChildren: OpenChild[] = [];
  let nextPid = 1000;
  return {
    requests,
    kills,
    terms,
    openChildren,
    spawn: (request) => {
      requests.push(request);
      const pid = nextPid++;
      if (options.open === true) {
        let stdout = '';
        let stderr = '';
        let resolveExit: (value: { code: number | null; signal: string | null }) => void = () => undefined;
        let resolveOutput: (value: { stdout: string; stderr: string }) => void = () => undefined;
        const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
          resolveExit = resolve;
        });
        const output = new Promise<{ stdout: string; stderr: string }>((resolve) => {
          resolveOutput = resolve;
        });
        const child: OpenChild = {
          push: (stream, text) => {
            if (stream === 'stdout') stdout += text;
            else stderr += text;
            request.onChunk?.(stream, text);
          },
          finish: (result = {}) => {
            resolveExit({ code: result.code === undefined ? 0 : result.code, signal: result.signal === undefined ? null : result.signal });
            resolveOutput({ stdout, stderr });
          },
        };
        openChildren.push(child);
        return Promise.resolve({ pid, startTime: `start of ${pid}`, exit, output });
      }
      const reply = options.reply?.(request) ?? {};
      const stdout = reply.chunks === undefined ? reply.stdout ?? '' : joined(reply.chunks, 'stdout');
      const stderr = reply.chunks === undefined ? reply.stderr ?? '' : joined(reply.chunks, 'stderr');
      if (request.onChunk !== undefined) {
        if (reply.chunks !== undefined) {
          for (const chunk of reply.chunks) request.onChunk(chunk.stream, chunk.text);
        } else {
          if (stdout !== '') request.onChunk('stdout', stdout);
          if (stderr !== '') request.onChunk('stderr', stderr);
        }
      }
      return Promise.resolve({
        pid,
        startTime: `start of ${pid}`,
        exit: Promise.resolve({ code: reply.code ?? 0, signal: null }),
        output: Promise.resolve({ stdout, stderr }),
      });
    },
    killTree: (pid, startTime) => {
      kills.push({ pid, startTime });
      return Promise.resolve('killed' as const);
    },
    termTree: (pid, startTime) => {
      terms.push({ pid, startTime });
      return Promise.resolve('killed' as const);
    },
  };
}

interface PsProcess {
  pid: number;
  ppid: number;
  pgid?: number;
  command: string;
}

interface GroupMember {
  pid: number;
  command: string;
}

interface TermSnapshot {
  members: readonly GroupMember[];
}

interface FreshGroup {
  pgid: number;
  command: string;
}

/** Rows of `ps -A -o pid=,ppid=,pgid=,command=`. A line with only `pid ppid` has no `pgid` and an empty command. */
function parsePsProcesses(psOutput: string): PsProcess[] {
  const rows: PsProcess[] = [];
  for (const line of psOutput.split('\n')) {
    const parts = line.trim().split(/\s+/);
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid) || pid < 1) continue;
    const hasPgid = parts[2] !== undefined && Number.isInteger(Number(parts[2]));
    rows.push({
      pid,
      ppid,
      pgid: hasPgid ? Number(parts[2]) : undefined,
      command: parts.slice(hasPgid ? 3 : 2).join(' '),
    });
  }
  return rows;
}

/** Pids of every descendant of `root`, deepest first. */
function descendantsDeepestFirst(rows: readonly PsProcess[], root: number): number[] {
  const childrenOf = new Map<number, number[]>();
  for (const { pid, ppid } of rows) childrenOf.set(ppid, [...(childrenOf.get(ppid) ?? []), pid]);
  const visit = (pid: number): number[] =>
    (childrenOf.get(pid) ?? []).flatMap((child) => [...visit(child), child]);
  return visit(root);
}

/** Rows whose process group is `root`: descendants first, then the root, then any other member by pid. */
function groupMembers(rows: readonly PsProcess[], root: number): GroupMember[] {
  const order = [...descendantsDeepestFirst(rows, root), root];
  const rank = (pid: number): number => {
    const index = order.indexOf(pid);
    return index < 0 ? order.length : index;
  };
  return rows
    .filter((row) => row.pgid === root)
    .sort((a, b) => rank(a.pid) - rank(b.pid) || a.pid - b.pid)
    .map(({ pid, command }) => ({ pid, command }));
}

const isAlive = (pid: number): boolean => {
  if (pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    // SAFETY: process.kill throws a system error, which is an ErrnoException with an optional code.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

const signalIgnoringGone = (pid: number, signal: 'SIGTERM' | 'SIGKILL'): void => {
  if (pid < 1) return;
  try {
    process.kill(pid, signal);
  } catch {
    // Already exited between listing and killing.
  }
};

/** Sends `signal` to the descendants of `root` deepest first, then the root; returns the pids it signalled. */
function signalListed(signal: 'SIGTERM' | 'SIGKILL', root: number, rows: readonly PsProcess[]): Set<number> {
  const pids = [...descendantsDeepestFirst(rows, root), root];
  for (const pid of pids) signalIgnoringGone(pid, signal);
  return new Set(pids);
}

const readListing = async (run: RunCommand): Promise<PsProcess[]> =>
  parsePsProcesses((await run('ps', ['-A', '-o', 'pid=,ppid=,pgid=,command='])).stdout);

/** `pgid` and `command` from `ps -o pgid=,command= -p <pid>`; undefined when the pid is gone or the text is not that. */
function parseFresh(result: CommandResult): FreshGroup | undefined {
  if (result.exitCode !== 0) return undefined;
  const parts = result.stdout.trim().split(/\s+/);
  const pgid = Number(parts[0]);
  if (!Number.isInteger(pgid)) return undefined;
  return { pgid, command: parts.slice(1).join(' ') };
}

/** True when `pid` still leads `root`'s group and, if `termTree` listed it, still runs the listed command. */
async function confirmMember(
  run: RunCommand,
  root: number,
  pid: number,
  snapshot: TermSnapshot | undefined,
): Promise<boolean> {
  const fresh = parseFresh(await run('ps', ['-o', 'pgid=,command=', '-p', String(pid)]));
  if (fresh === undefined || fresh.pgid !== root) return false;
  const listed = snapshot?.members.find((member) => member.pid === pid);
  return listed === undefined || listed.command === fresh.command;
}

/** A zombie has exited and only waits to be collected; it keeps its pid and group but shows no command. */
async function isZombie(run: RunCommand, pid: number): Promise<boolean> {
  const result = await run('ps', ['-o', 'stat=', '-p', String(pid)]);
  return result.exitCode === 0 && result.stdout.trim().startsWith('Z');
}

/** SIGKILLs every row of the alive root's group that `signalListed` did not reach and `confirmMember` accepts. */
async function signalUnlistedGroup(
  run: RunCommand,
  root: number,
  rows: readonly PsProcess[],
  snapshot: TermSnapshot | undefined,
  signalled: ReadonlySet<number>,
): Promise<void> {
  for (const row of rows) {
    if (row.pgid !== root || signalled.has(row.pid)) continue;
    if (await confirmMember(run, root, row.pid, snapshot)) signalIgnoringGone(row.pid, 'SIGKILL');
  }
}

/**
 * SIGKILLs the live members of a gone (or zombie) root's group, other than the root itself. Stops when the
 * root pid is live again, which means the number was recycled.
 */
async function reapGroup(
  run: RunCommand,
  root: number,
  snapshot: TermSnapshot,
): Promise<'killed' | 'pid_reused' | 'gone'> {
  const rows = await readListing(run);
  let sent = false;
  for (const row of rows) {
    if (row.pgid !== root || row.pid === root) continue;
    if (isAlive(root) && !(await isZombie(run, root))) return sent ? 'killed' : 'pid_reused';
    if (!(await confirmMember(run, root, row.pid, snapshot))) continue;
    signalIgnoringGone(row.pid, 'SIGKILL');
    sent = true;
  }
  return sent ? 'killed' : 'gone';
}

interface Chunks {
  stdout: string[];
  stderr: string[];
}

/**
 * POSIX Spawner. Each child leads its own process group. `killTree` sends SIGKILL and `termTree`
 * SIGTERM to the descendants first, then the parent, and only when the pid is still the recorded process.
 * `termTree` remembers the group; a later `killTree` also SIGKILLs members still in it, even when the pid is gone.
 */
export function createPosixSpawner(options: {
  processTable: ProcessTable;
  deps: Deps;
  run?: RunCommand;
}): Spawner {
  const { processTable, deps } = options;
  const run = options.run ?? runCommand;
  const snapshots = new Map<number, TermSnapshot>();
  return {
    spawn: (request) =>
      new Promise((resolve, reject) => {
        const pipe = request.background === true ? 'ignore' : 'pipe';
        const child = spawn(request.command, [...request.args], {
          cwd: request.cwd,
          env: { ...process.env, ...request.env },
          detached: true,
          stdio: ['ignore', pipe, pipe],
        });
        trackGroup(child);
        if (request.background === true) child.unref();
        const chunks: Chunks = { stdout: [], stderr: [] };
        // The step runner fans conversation and screenshots into this one callback.
        child.stdout?.setEncoding('utf8').on('data', (text: string) => {
          chunks.stdout.push(text);
          request.onChunk?.('stdout', text);
        });
        child.stderr?.setEncoding('utf8').on('data', (text: string) => {
          chunks.stderr.push(text);
          request.onChunk?.('stderr', text);
        });
        const output = new Promise<{ stdout: string; stderr: string }>((done) =>
          child.once('close', () => done({ stdout: chunks.stdout.join(''), stderr: chunks.stderr.join('') })),
        );
        child.once('error', (error) =>
          reject(
            new FactoryError({
              code: 'spawn_failed',
              message: `Could not start ${request.command}: ${error.message}.`,
              where: request.command,
              next: 'check that the command is installed and the folder exists',
              exitCode: 2,
            }),
          ),
        );
        child.once('spawn', () => {
          // SAFETY: the spawn event fired, so the child started and has a pid.
          const pid = child.pid as number;
          const startedAt = deps.now();
          // Listening before `ps` answers: a short child may exit first.
          const exit = new Promise<{ code: number | null; signal: string | null }>((done) =>
            child.once('exit', (code, signal) => done({ code, signal })),
          );
          void processTable.startTime(pid).then((startTime) => {
            processTable.record({ pid, command: commandLine(request), startedAt, startTime });
            resolve({ pid, startTime, exit, output });
          }, reject);
        });
      }),
    killTree: async (pid, startTime) => {
      const snapshot = snapshots.get(pid);
      if (!isAlive(pid)) {
        if (snapshot === undefined) return 'gone';
        return reapGroup(run, pid, snapshot);
      }
      if (!(await processTable.stillMatches(pid, startTime))) {
        if (snapshot === undefined || !(await isZombie(run, pid))) return 'pid_reused';
        return reapGroup(run, pid, snapshot);
      }
      const rows = await readListing(run);
      const signalled = signalListed('SIGKILL', pid, rows);
      await signalUnlistedGroup(run, pid, rows, snapshot, signalled);
      return 'killed';
    },
    termTree: async (pid, startTime) => {
      if (!isAlive(pid)) return 'gone';
      if (!(await processTable.stillMatches(pid, startTime))) return 'pid_reused';
      const rows = await readListing(run);
      snapshots.set(pid, { members: groupMembers(rows, pid) });
      signalListed('SIGTERM', pid, rows);
      return 'killed';
    },
  };
}
