import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { openEventLog, type EventLog } from '../../src/event-log/open.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from './event-log.js';
import { createFakeDeps, type FakeDeps } from './fake-deps.js';
import { pointEnvAt, snapshotTree } from './status.js';

export const LIVE_STARTED = '2026-12-01T00:00:00.000Z';
const LIVE_STARTED_MS = Date.parse(LIVE_STARTED);
const LIVE_REPO = 'example-frontend';
export const LIVE_TICKET = 'FE-123';
export const LIVE_RUN = 'run_0001';
export const LIVE_PID = 4242;
export const LIVE_COMMAND = 'agent --mode ask';
export const LIVE_PROMPT = 'Write the list view.';

export interface LiveExitHome {
  sb: EventLogSandbox;
  deps: FakeDeps;
  runFolder: string;
}

function ticketJson(): string {
  return JSON.stringify({
    ticket: {
      key: LIVE_TICKET,
      summary: 'Add list view',
      description: 'Runs listed on one page.',
      acceptanceCriteria: 'The list shows one card per run.',
      status: 'To Do',
    },
    hash: { digest: '0'.repeat(64) },
  });
}

/** Flow A run in building, with steps, a cost, a live process, and a per-run folder. */
export function seedLiveExit(): LiveExitHome {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  const deps = createFakeDeps({ start: LIVE_STARTED_MS });
  const log: EventLog = track(openEventLog({ env: sb.env, deps }));
  log.insertRun(runInput({
    run_id: LIVE_RUN,
    ticket: LIVE_TICKET,
    repo: LIVE_REPO,
    flow: 'A',
    status: 'building',
    started_at: LIVE_STARTED,
  }));
  log.upsertStep({
    run_id: LIVE_RUN,
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'done',
    started_at: LIVE_STARTED,
    ended_at: LIVE_STARTED,
  });
  log.upsertStep({
    run_id: LIVE_RUN,
    step: 'build',
    attempt: 1,
    role: 'builder',
    status: 'running',
    started_at: LIVE_STARTED,
  });
  log.appendEvent({
    run_id: LIVE_RUN,
    type: 'usage',
    step: 'build',
    attempt: 1,
    started_at: LIVE_STARTED,
    cost_usd: 1.5,
    usage_source: 'reported',
  });
  log.appendProcess({
    run_id: LIVE_RUN,
    step: 'build',
    pid: LIVE_PID,
    command: LIVE_COMMAND,
    start_time: `start of ${LIVE_PID}`,
    started_at: LIVE_STARTED,
  });
  log.close();

  createRunFolder({ env: sb.env, repo: LIVE_REPO, ticket: LIVE_TICKET });
  const runFolder = openRunFolder(sb.env, { repo: LIVE_REPO, ticket: LIVE_TICKET }).run(LIVE_RUN).create();
  mkdirSync(join(runFolder, 'prompts'), { recursive: true });
  writeFileSync(join(runFolder, 'prompts', 'build.md'), LIVE_PROMPT);
  writeFileSync(join(runFolder, 'ticket.json'), ticketJson());
  return { sb, deps, runFolder };
}

/** 500 finished runs. Status `passed` so one ticket can hold every row under `runs_one_active`. */
export function seedFiveHundred(): LiveExitHome {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  const deps = createFakeDeps({ start: LIVE_STARTED_MS });
  const log: EventLog = track(openEventLog({ env: sb.env, deps }));
  for (let n = 1; n <= 500; n += 1) {
    const runId = `run_${String(n).padStart(4, '0')}`;
    log.insertRun(runInput({
      run_id: runId,
      ticket: LIVE_TICKET,
      repo: LIVE_REPO,
      flow: 'A',
      status: 'passed',
      started_at: LIVE_STARTED,
      ended_at: LIVE_STARTED,
    }));
  }
  log.close();
  return { sb, deps, runFolder: join(runFolderPath(sb.env, LIVE_REPO, LIVE_TICKET), 'runs', LIVE_RUN) };
}

/** SHA-256 of `factory.db` plus `factory.db-wal` when that sidecar exists. `-shm` is skipped. */
export function hashDatabase(dbPath: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(dbPath));
  const wal = `${dbPath}-wal`;
  if (existsSync(wal)) hash.update(readFileSync(wal));
  return hash.digest('hex');
}

/** SHA-256 of the per-run folder snapshot, including file bytes. */
export function hashRunFolder(folder: string): string {
  return createHash('sha256').update(JSON.stringify(snapshotTree(folder))).digest('hex');
}
