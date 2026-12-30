import { z } from 'zod';

import { chromeFolder, removeChromeProfile } from '../ports/chrome-profiles.js';
import type { ProcessTable } from '../ports/process-table.js';
import type { Spawner } from '../ports/spawner.js';
import { isoNow, type RunStateContext, type RunStatus } from '../run-state/context.js';
import type { Run } from '../session/run.js';

export interface KillRunOptions {
  run: Run;
  spawner: Spawner;
  processTable: ProcessTable;
  /** Wait after the polite stop before SIGKILL, in ms. Defaults to 10 000. */
  graceMs?: number;
}

type TreeResult = 'killed' | 'pid_reused' | 'gone';

interface KilledProcess {
  pid: number;
  /** What the polite stop (`termTree`) reported. */
  term: TreeResult;
  /** What `killTree` reported, or null when the tree was already gone after the grace. */
  kill: TreeResult | null;
}

export interface KillRunResult {
  runId: string;
  /** The status the run had before the kill. */
  previousStatus: RunStatus;
  processes: KilledProcess[];
  /** See `StoppedProcesses`. */
  profileLeft: string | undefined;
}

/** What `kill` and `abandon` say about a profile folder that is still there. */
export const profileLeftLine = (path: string | undefined): string[] =>
  path === undefined ? [] : [`Could not remove ${path}. It can hold login cookies, so delete it by hand.`];

/** The FR-31 estimate for how long a worker gets to stop on its own. */
const DEFAULT_GRACE_MS = 10_000;
/** How often the grace wait looks again at whether the trees are gone. */
const POLL_MS = 50;

interface OpenProcess {
  id: number;
  pid: number;
  startTime: string;
}

const openProcesses = ({ reader }: RunStateContext, runId: string): OpenProcess[] =>
  reader
    .query('SELECT id, pid, start_time FROM processes WHERE run_id = ? AND ended_at IS NULL ORDER BY id', runId)
    .map((row) => ({ id: Number(row.id), pid: Number(row.pid), startTime: String(row.start_time) }));

const stillRunning = async (processTable: ProcessTable, rows: OpenProcess[]): Promise<OpenProcess[]> => {
  const alive: OpenProcess[] = [];
  for (const row of rows) {
    if (await processTable.stillMatches(row.pid, row.startTime)) alive.push(row);
  }
  return alive;
};

/** Waits until none of `rows` still runs, or `graceMs` has passed; returns the ones that still do. */
async function waitForExit(
  { deps }: RunStateContext,
  processTable: ProcessTable,
  rows: OpenProcess[],
  graceMs: number,
): Promise<OpenProcess[]> {
  const deadline = deps.now() + graceMs;
  let alive = rows;
  for (;;) {
    alive = await stillRunning(processTable, alive);
    const remaining = deadline - deps.now();
    if (alive.length === 0 || remaining <= 0) return alive;
    await deps.sleep(Math.min(POLL_MS, remaining));
  }
}

export interface StopProcessesOptions extends RunStateContext {
  runId: string;
  spawner: Spawner;
  processTable: ProcessTable;
  /** Wait after the polite stop before SIGKILL, in ms. Defaults to 10 000. */
  graceMs?: number;
}

export interface StoppedProcesses {
  /** The process rows that were open and are now ended. */
  rows: readonly OpenProcess[];
  processes: KilledProcess[];
  /** The folder of the run's Chrome profiles, which can hold login cookies, when it could not be removed. */
  profileLeft: string | undefined;
}

/**
 * Gives every open process row of a run a polite stop (`termTree`), then `killTree` to the trees that still
 * run after the grace. `killTree` also runs for a `killed` term whose pid has already exited, which reaps that
 * pid's process group. Ends each stopped process row, then removes the run's Chrome profiles. Does not change the run
 * status.
 */
export async function stopRunProcesses(options: StopProcessesOptions): Promise<StoppedProcesses> {
  const { runId, spawner, processTable, graceMs = DEFAULT_GRACE_MS, ...context } = options;
  const rows = openProcesses(context, runId);
  const term = new Map<number, TreeResult>();
  for (const row of rows) term.set(row.id, await spawner.termTree(row.pid, row.startTime));

  const stopping = rows.filter((row) => term.get(row.id) === 'killed');
  const stubborn = await waitForExit(context, processTable, stopping, graceMs);
  const kill = new Map<number, TreeResult>();
  for (const row of stubborn) kill.set(row.id, await spawner.killTree(row.pid, row.startTime));
  for (const row of stopping) {
    if (kill.has(row.id)) continue;
    // The recorded pid already exited; this reaps its process group. The result is dropped so `kill` stays null.
    await spawner.killTree(row.pid, row.startTime);
  }

  const processes = rows.map((row) => ({
    pid: row.pid,
    term: term.get(row.id) ?? 'gone',
    kill: kill.get(row.id) ?? null,
  }));
  for (const row of rows) context.log.endProcess(row.id);
  const profiles = chromeFolder(context.env, runId);
  let profileLeft: string | undefined;
  try {
    removeChromeProfile(profiles);
  } catch {
    // The run is stopped all the same, so its command goes on and the person is told.
    profileLeft = profiles;
  }
  return { rows, processes, profileLeft };
}

/**
 * Moves a run to `killed` through `transition` and stops its process trees. The status comes first: the command
 * that works on the run sees it before its worker dies, so it neither starts a step nor picks another status. Each
 * recorded process then gets a polite stop (`termTree`); trees that still run after the grace get `killTree`, and
 * so does a `killed` term whose pid has already exited, which reaps its process group. `stopRunProcesses` ends the
 * process rows. Last a `killed` event is appended. The worktree is never touched. A run that is already `killed`
 * is not changed again: it only stops what is still alive.
 * A `needs_human` run with open process rows waits for a login: they are stopped and it stays `needs_human`.
 * Any other run that is neither in a phase nor `killed` is refused as `illegal_transition` before anything is signalled.
 */
export async function killRun(options: KillRunOptions): Promise<KillRunResult> {
  const { run, spawner, processTable, graceMs } = options;
  const context = run.context;
  const runId = run.runId;
  const previousStatus = run.status();
  const waiting = previousStatus === 'needs_human' && openProcesses(context, runId).length > 0;
  if (!waiting) run.transition('killed');
  const { rows, processes, profileLeft } = await stopRunProcesses({ ...context, runId, spawner, processTable, graceMs });
  if (!waiting && (previousStatus !== 'killed' || rows.length > 0)) {
    const open = context.reader.query(
      `SELECT step, attempt FROM steps WHERE run_id = ? AND status = 'running'`,
      runId,
    );
    const runningStep = z.object({
      step: z.string().min(1),
      attempt: z.union([z.number().int(), z.bigint()]).transform((value) => Number(value)),
    });
    for (const row of open) {
      const parsed = runningStep.safeParse(row);
      if (!parsed.success) continue;
      context.log.upsertStep({
        run_id: runId,
        step: parsed.data.step,
        attempt: parsed.data.attempt,
        status: 'failed',
        exit_reason: 'killed',
        ended_at: isoNow(context),
      });
    }
    // shortcut: the step update and the killed event are two writes; wrap them when the log exposes a transaction.
    context.log.appendEvent({ run_id: runId, type: 'killed', status: 'killed', payload: { processes } });
  }
  return { runId, previousStatus, processes, profileLeft };
}
