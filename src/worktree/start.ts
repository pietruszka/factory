import type { EventLogReadOnly } from '../event-log/open.js';
import { readPresentPayload } from '../event-log/payloads.js';
import { refused } from '../platform/errors.js';
import type { RunStatus } from '../run-state/context.js';
import type { TransitionOptions } from '../run-state/transition.js';
import type { Run } from '../session/run.js';
import { allowedPathsOverlap } from './overlap.js';

/** At most this many runs may build at once (ADR-007). */
const MAX_BUILDING_RUNS = 2;

export interface AssertCanStartOptions {
  reader: EventLogReadOnly;
  /** The run that wants to build. It is not counted as one of the building runs. */
  runId: string;
  /** Globs of the paths the run may write. Missing or empty means everything. */
  allowedPaths?: readonly string[];
}

/** The phases in which a run can change its worktree. In every other status it holds no files. */
const BUILDING_PHASES = ['reproducing', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr'] as const satisfies readonly RunStatus[];
const BUILDING_SQL = BUILDING_PHASES.map((phase) => `'${phase}'`).join(', ');

interface BuildingRun {
  runId: string;
  repo: string;
  ticket: string;
  /** Undefined when the run saved none. */
  allowedPaths: string[] | undefined;
}

/** A review (flow F) shares phase names with a build, but changes no file of the repo. */
function buildingRuns(reader: EventLogReadOnly, runId: string): BuildingRun[] {
  const rows = reader.query(
    `SELECT r.run_id AS run_id, r.repo AS repo, r.ticket AS ticket,
            (SELECT e.payload_json FROM events e
              WHERE e.run_id = r.run_id AND e.type = 'paths_claimed'
              ORDER BY e.id DESC LIMIT 1) AS payload_json
       FROM runs r
      WHERE r.status IN (${BUILDING_SQL}) AND r.run_id <> ? AND r.flow <> 'F'
      ORDER BY r.started_at, r.run_id`,
    runId,
  );
  return rows.map((row) => ({
    runId: String(row.run_id),
    repo: String(row.repo),
    ticket: String(row.ticket),
    allowedPaths: readPresentPayload(row, 'paths_claimed')?.allowed_paths,
  }));
}

/**
 * Refuses a third building run as `worktree_busy`, and one whose allowed paths may overlap those of a building run of
 * the same repo as `worktree_overlap`. There is no queue (P-5, NFR-21). Reads the event log only. A run that plans,
 * waits for a person or has stopped holds no files: its build or resume comes through here again. A run whose factory
 * process died is still in its phase, so it counts until it is resumed, killed or abandoned.
 */
export function assertCanStart({ reader, runId, allowedPaths }: AssertCanStartOptions): void {
  const building = buildingRuns(reader, runId);

  if (building.length >= MAX_BUILDING_RUNS) {
    throw refused({
      code: 'worktree_busy',
      message: `${building.length} runs are already building (${building.map((run) => `${run.runId} of ${run.ticket}`).join(', ')}). At most ${MAX_BUILDING_RUNS} may build at once.`,
      where: 'runs',
      next: 'Wait for one of them to finish, or stop one with factory kill, then run this command again. Runs are not queued.',
      nextCommand: 'factory status',
    });
  }

  const repo = reader.query('SELECT repo FROM runs WHERE run_id = ?', runId)[0]?.repo;
  const clash = building.find((run) => run.repo === repo && allowedPathsOverlap(run.allowedPaths, allowedPaths));
  if (clash) {
    throw refused({
      code: 'worktree_overlap',
      message: `The allowed paths of this run may overlap those of ${clash.runId} of ${clash.ticket}, which is building. Two runs of one repo may build at once only when their paths are disjoint.`,
      where: clash.runId,
      next: `Wait for ${clash.ticket} to finish, or stop it with factory kill ${clash.ticket}, then run this command again.`,
      nextCommand: `factory status ${clash.ticket}`,
    });
  }
}

/**
 * Moves the run to `phase` and saves the paths it holds from then on. The check of `assertCanStart`, the paths and the
 * status are one transaction, so two commands cannot both pass.
 */
export function claimPaths(run: Run, allowedPaths: readonly string[], phase: RunStatus, options?: TransitionOptions): void {
  const { log, reader } = run.context;
  log.atomically(() => {
    assertCanStart({ reader, runId: run.runId, allowedPaths });
    log.appendEvent({ run_id: run.runId, type: 'paths_claimed', payload: { allowed_paths: [...allowedPaths] } });
    run.transition(phase, options);
  });
}
