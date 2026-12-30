import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { DEV_HOME_MARKER } from '../../src/dev/home.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { createWorktree } from '../../src/worktree/create.js';
import { assertCanStart } from '../../src/worktree/start.js';
import { runCapture, parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { openRaw } from '../support/event-log.js';
import { allGone, startWorkerInRun } from '../support/kill.js';
import { resumeCli } from '../support/resume.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { makeWorkRepo } from '../support/work-repo.js';
import { eventsOf } from '../support/worktree-fixture.js';

let previousFactoryHome: string | undefined;

beforeEach(() => {
  previousFactoryHome = process.env.FACTORY_HOME;
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (previousFactoryHome === undefined) {
    delete process.env.FACTORY_HOME;
  } else {
    process.env.FACTORY_HOME = previousFactoryHome;
  }
  await cleanupRunStateTest();
});

/** `run-1` for example-frontend / FE-123, with HOME and FACTORY_HOME pointing at its temp folder. */
function setup(): RunStateFixture {
  const state = runStateFixture();
  process.env.HOME = state.fx.sb.tmp;
  process.env.FACTORY_HOME = state.fx.sb.home;
  return state;
}

/** Runs `factory abandon ...` from inside the disposable example-frontend checkout. */
const abandon = (state: RunStateFixture, args: string[]) => runCapture(['abandon', ...args], { cwd: state.fx.repo.path });

/** A real worktree whose latest `worktree_created` event allows `src/**`, then status `timeout`. */
function timeoutWithPaths(state: RunStateFixture): void {
  createWorktree(state.fx.options({ allowedPaths: ['src/**'] }));
  state.arrange('timeout');
}

const outcomeRows = (state: RunStateFixture) => state.rows('SELECT outcome, reason, note FROM outcomes');

describe('factory abandon FE-123', () => {
  test('factory abandon FE-123 on a timeout run exits 0, records abandoned, and keeps the worktree', async () => {
    const state = setup();
    timeoutWithPaths(state);

    const run = await abandon(state, ['FE-123', '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(envelope.next_command).toBe('factory run FE-123');
    expect(state.status()).toBe('abandoned');
    expect(eventsOf(state.fx.reader, 'run-1', 'abandoned')).toHaveLength(1);
    expect(outcomeRows(state)).toEqual([{ outcome: 'abandoned', reason: 'superseded', note: null }]);
    expect(existsSync(state.worktree)).toBe(true);
  });

  test('after that abandon, a run of FE-124 with allowed paths src/** is not worktree_overlap', async () => {
    const state = setup();
    timeoutWithPaths(state);
    expect((await abandon(state, ['FE-123'])).exitCode, 'abandon').toBe(0);
    state.fx.addRun({ run_id: 'run-2', ticket: 'FE-124' });

    expect(() => assertCanStart({ reader: state.fx.reader, runId: 'run-2', allowedPaths: ['src/**'] })).not.toThrow();
  });

  test('factory resume FE-123 on that abandoned run exits 2 as run_not_resumable', async () => {
    const state = setup();
    state.arrange('abandoned');
    const worker = state.scenarioRuntime('hang');

    const run = await resumeCli(state, ['FE-123', '--json'], worker);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.errors[0]?.code).toBe('run_not_resumable');
    expect(state.status()).toBe('abandoned');
    expect(worker.requests).toEqual([]);
  });

  test('factory abandon FE-123 --reason scope --note "wrong ticket" stops the live fake process and stores that reason and note', async () => {
    const state = setup();
    const worker = await startWorkerInRun(state, 'hang');

    const run = await abandon(state, ['FE-123', '--reason', 'scope', '--note', 'wrong ticket']);

    expect(run.exitCode, run.stderr).toBe(0);
    await allGone([worker.pid, ...worker.descendants]);
    expect(state.status()).toBe('abandoned');
    expect(outcomeRows(state)).toEqual([{ outcome: 'abandoned', reason: 'scope', note: 'wrong ticket' }]);
    expect(existsSync(state.worktree)).toBe(true);
    await worker.step.result;
  }, 20_000);

  test('a second abandon of FE-123 exits 2 and writes nothing more', async () => {
    const state = setup();
    timeoutWithPaths(state);
    expect((await abandon(state, ['FE-123'])).exitCode).toBe(0);

    const run = await abandon(state, ['FE-123', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors[0]?.code).toBe('run_not_found');
    expect(eventsOf(state.fx.reader, 'run-1', 'abandoned')).toHaveLength(1);
    expect(outcomeRows(state)).toHaveLength(1);
    expect(state.status()).toBe('abandoned');
  });
});

describe('factory abandon refusals', () => {
  test('factory abandon FE-126 with no open run exits 2 and writes no event and no outcome row', async () => {
    const state = setup();
    const events = state.rows('SELECT id FROM events').length;
    const outcomes = state.rows('SELECT id FROM outcomes').length;

    const run = await abandon(state, ['FE-126', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors[0]?.code).toBe('run_not_found');
    expect(state.rows('SELECT id FROM events')).toHaveLength(events);
    expect(state.rows('SELECT id FROM outcomes')).toHaveLength(outcomes);
  });

  test('an unknown --reason is reason_invalid, exit 2, and writes nothing', async () => {
    const state = setup();
    state.arrange('timeout');
    const signal = vi.spyOn(process, 'kill').mockImplementation(() => true);

    const run = await abandon(state, ['FE-123', '--reason', 'nope', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors[0]?.code).toBe('reason_invalid');
    expect(state.status()).toBe('timeout');
    expect(eventsOf(state.fx.reader, 'run-1', 'abandoned')).toHaveLength(0);
    expect(outcomeRows(state)).toHaveLength(0);
    expect(signal.mock.calls.filter((call) => call[1] !== 0)).toEqual([]);
  });
});

/** Labels a complete database as version 1 so the next writable open migrates it. */
function labelVersion1(state: RunStateFixture): void {
  const raw = openRaw(state.fx.sb.dbPath);
  raw.exec('PRAGMA busy_timeout = 5000');
  raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  raw.exec('ALTER TABLE processes DROP COLUMN start_time');
  raw.prepare("UPDATE meta SET value = '1' WHERE key = 'schema_version'").run();
}

const schemaVersion = (state: RunStateFixture): string => {
  const raw = openRaw(state.fx.sb.dbPath, { readOnly: true });
  return String(raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value);
};

const errorCode = (run: CliRun): string | undefined => parseEnvelope(run).errors[0]?.code;

describe('factory abandon upgrades a version 1 database', () => {
  test('factory abandon FE-123 on a version 1 file upgrades it to version 2 and abandons the run', async () => {
    const state = setup();
    state.arrange('timeout');
    labelVersion1(state);

    const run = await abandon(state, ['FE-123', '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(schemaVersion(state)).toBe('5');
    expect(state.status()).toBe('abandoned');
    expect(envelope.next_command).toBe('factory run FE-123');
    expect(envelope.message).not.toContain('Warning:');
  });

  test('factory status on that version 1 file stays db_schema_older and the file stays version 1', async () => {
    const state = setup();
    labelVersion1(state);

    const run = await runCapture(['status', 'FE-123', '--json'], { cwd: state.fx.sb.tmp });

    expect(run.exitCode).toBe(4);
    expect(errorCode(run)).toBe('db_schema_older');
    expect(schemaVersion(state)).toBe('1');
  });

  test('a version 1 file with an orphan events row upgrades, warns, and still abandons', async () => {
    const state = setup();
    state.arrange('timeout');
    const raw = openRaw(state.fx.sb.dbPath);
    raw.exec('PRAGMA busy_timeout = 5000');
    raw.exec('PRAGMA foreign_keys = OFF');
    raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    raw.prepare("INSERT INTO events (run_id, type, started_at) VALUES ('missing', 'kept', '2026-01-01T00:00:00.000Z')").run();
    raw.exec('ALTER TABLE processes DROP COLUMN start_time');
    raw.prepare("UPDATE meta SET value = '1' WHERE key = 'schema_version'").run();

    const run = await abandon(state, ['FE-123', '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(schemaVersion(state)).toBe('5');
    expect(envelope.message).toContain('Warning: foreign key violation already present: events rowid 1');
    expect(state.rows("SELECT run_id FROM events WHERE run_id = 'missing'")).toEqual([{ run_id: 'missing' }]);
    expect(state.status()).toBe('abandoned');
  });

  test('kill, resume, outcome, approve, dev-approve, clean and run on another ticket upgrade the file and are not db_schema_older', async () => {
    const state = setup();
    writeFileSync(join(state.fx.sb.home, DEV_HOME_MARKER), '');
    const sandbox = join(state.fx.sb.home, 'cache', 'sandbox', 'todo-app');
    const repo = makeWorkRepo(sandbox);
    mkdirSync(join(state.fx.sb.home, 'repos'), { recursive: true });
    writeFileSync(
      join(state.fx.sb.home, 'repos', 'todo-app.yaml'),
      [
        'match:',
        `  path: ${repo.path}`,
        'base_branch: main',
        'package_manager: npm',
        'install: npm ci',
        'gates:',
        '  lint: npm run lint',
        '  typecheck: npm run typecheck',
        '  test: npm test',
        '',
      ].join('\n'),
    );
    const commands = [
      ['kill', 'FE-999', '--json'],
      ['resume', 'FE-999', '--json'],
      ['outcome', 'FE-999', 'accepted', '--json'],
      ['approve', 'FE-999', '--json'],
      ['dev-approve', 'FE-999', '--json'],
      ['clean', '--json'],
      ['run', 'FE-999', '--json'],
    ];

    for (const args of commands) {
      labelVersion1(state);
      const cwd = args[0] === 'dev-approve' ? repo.path : state.fx.repo.path;
      const run = await runCapture(args, {
        cwd,
        commands:
          args[0] === 'run'
            ? { run: createRunCommand({ source: createRecordingTicketSource({ tickets: {} }) }) }
            : {},
      });
      expect(errorCode(run), `${args[0]} ${run.stderr}`).not.toBe('db_schema_older');
      expect(schemaVersion(state), args[0]).toBe('5');
    }
  });
});

describe('factory abandon finds the open run', () => {
  test('factory abandon FE-123 when the only run passed exits 2 and leaves the row', async () => {
    const state = setup();
    state.arrange('passed');

    const run = await abandon(state, ['FE-123', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors).toEqual([
      {
        code: 'run_not_found',
        message: 'There is no running or stopped run for FE-123 in example-frontend. Nothing was written.',
        where: 'FE-123',
        next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
      },
    ]);
    expect(state.status()).toBe('passed');
    expect(eventsOf(state.fx.reader, 'run-1', 'abandoned')).toHaveLength(0);
  });

  test('factory abandon FE-123 on a killed run ends abandoned', async () => {
    const state = setup();
    state.arrange('killed');

    const run = await abandon(state, ['FE-123', '--json']);

    expect(run.exitCode).toBe(0);
    expect(state.status()).toBe('abandoned');
  });
});
