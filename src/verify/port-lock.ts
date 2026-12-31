import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync as Database } from 'node:sqlite';

import type { Budget } from '../cost/budget.js';
import { DatabaseSync } from '../event-log/open.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { stopStage } from '../run/stage-stop.js';
import { assertNotKilled } from '../run-state/transition.js';
import type { Run } from '../session/run.js';

const POLL_MS = 500;
const SQLITE_BUSY = 5;

interface PortLockOptions {
  port: number;
  budget: Budget;
  /** The step that waits, and the start of the error code when the run's time ends first. */
  step: string;
  code: string;
}

/** False while another connection has the lock. */
function lock(db: Database): boolean {
  try {
    db.exec('BEGIN EXCLUSIVE');
    return true;
  } catch (error) {
    if (error instanceof Error && 'errcode' in error && error.errcode === SQLITE_BUSY) return false;
    throw error;
  }
}

/**
 * Runs `body` while no other factory run uses `port`, and waits for that. A kill ends the wait as `run_killed`, and the
 * run's wall-clock cap stops the run as `timeout`. The lock is a transaction on an empty SQLite file, because the
 * system frees it when this process dies, so there is no owner to check or clean up.
 */
export async function withPort<T>(run: Run, { port, budget, step, code }: PortLockOptions, body: () => Promise<T>): Promise<T> {
  const { env, deps } = run.context;
  const folder = join(resolveFactoryPaths(env).cacheRoot, 'ports');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, `${port}.lock`));
  try {
    while (!lock(db)) {
      assertNotKilled(run.context, run.runId);
      const capped = budget.enforce('timeout');
      if (capped !== undefined) stopStage(run, capped, { code, name: step, where: 'ui.port', detail: ` It was waiting for another run to free port ${port}.` });
      await deps.sleep(POLL_MS);
    }
    return await body();
  } finally {
    db.close();
  }
}
