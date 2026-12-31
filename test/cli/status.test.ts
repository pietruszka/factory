import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { StatusDocumentSchema, type StatusRow } from '../../src/status/list-runs.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { eventLogSandbox, openRaw } from '../support/event-log.js';
import {
  cleanupStatusTest,
  DAY,
  HOUR,
  iso,
  linesWith,
  MINUTE,
  NOW,
  pointEnvAt,
  prependToPath,
  seedThreeRuns,
  snapshotTree,
  statusCli,
  statusFixture,
} from '../support/status.js';
import { makeTempHome } from '../support/temp-home.js';

afterEach(() => {
  vi.restoreAllMocks();
  cleanupStatusTest();
});

/** The `data.rows` of a `--json` run, unparsed. */
const rowsOf = (run: CliRun): StatusRow[] => (parseEnvelope(run).data as { rows: StatusRow[] }).rows;

describe('factory status: active and recent runs', () => {
  test('exits 0 on linux', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);
    const run = await statusCli(fx, [], { os: 'linux' });
    expect(run.exitCode, run.stderr).toBe(0);
  });

  test('given two finished runs and one running run, factory status lists all three with ticket, repo, flow, status, current step, cost marked reported or estimated, and time since the last event, with the active run first', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);

    const run = await statusCli(fx, []);

    expect(run.exitCode, run.stderr).toBe(0);
    const running = linesWith(run.stdout, 'FE-123');
    const passed = linesWith(run.stdout, 'FE-101');
    const budget = linesWith(run.stdout, 'FE-102');
    expect([running.length, passed.length, budget.length]).toEqual([1, 1, 1]);

    // The active run is first, then the finished runs, newest last event first.
    const lines = run.stdout.split('\n');
    const at = (ticket: string): number => lines.findIndex((line) => line.includes(ticket));
    expect(at('FE-123')).toBeLessThan(at('FE-101'));
    expect(at('FE-101')).toBeLessThan(at('FE-102'));

    // ticket, repo, flow, status, current step, no cost, 5 minutes since the last event.
    expect(running[0]).toContain('example-frontend');
    expect(running[0]).toMatch(/\bB\b/);
    expect(running[0]).toContain('building');
    expect(running[0]).toContain('implement');
    expect(running[0]).not.toMatch(/reported|estimated/);
    expect(running[0]).toMatch(/\b5 ?m(in)?\b/);
    expect(running[0]).not.toContain('stale');

    // A cost whose events were all reported, 2 hours since the last event.
    expect(passed[0]).toContain('example-frontend');
    expect(passed[0]).toMatch(/\bA\b/);
    expect(passed[0]).toContain('passed');
    expect(passed[0]).toContain('prepare');
    expect(passed[0]).toContain('0.75');
    expect(passed[0]).toContain('reported');
    expect(passed[0]).toMatch(/\b2 ?h\b/);

    // One estimated event makes the sum estimated, 1 day since the last event.
    expect(budget[0]).toContain('example-frontend');
    expect(budget[0]).toMatch(/\bC\b/);
    expect(budget[0]).toContain('budget');
    expect(budget[0]).toContain('implement');
    expect(budget[0]).toContain('1.5');
    expect(budget[0]).toContain('estimated');
    expect(budget[0]).toMatch(/\b1 ?d\b/);
  });
});

describe('factory status --json', () => {
  test('factory status --json prints one document with schema_version that parses against the status schema and holds the same rows in the same order as the text output', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);

    const json = await statusCli(fx, ['--json']);
    const text = await statusCli(fx, []);

    expect(json.exitCode, json.stderr).toBe(0);
    expect(text.exitCode, text.stderr).toBe(0);
    // stdout is exactly one JSON document.
    const envelope = parseEnvelope(json);
    expect(envelope).toMatchObject({ schema_version: 1, command: 'status', ok: true, exit_code: 0, errors: [] });
    const data = envelope.data as { schema_version: number };
    expect(data.schema_version).toBe(1);
    const document = StatusDocumentSchema.parse(data);
    expect(document.rows.map((row) => row.ticket)).toEqual(['FE-123', 'FE-101', 'FE-102']);
    expect(StatusDocumentSchema.safeParse({ ...data, schema_version: 2 }).success).toBe(false);

    // The text holds the same rows in the same order.
    const lines = text.stdout.split('\n');
    const positions = document.rows.map((row) => {
      const index = lines.findIndex((line) => line.includes(row.ticket));
      const line = lines[index] ?? '';
      expect(line, `text line of ${row.ticket}`).toContain(row.repo);
      expect(line).toContain(row.status);
      if (row.current_step !== null) expect(line).toContain(row.current_step);
      if (row.cost_source !== undefined) expect(line).toContain(row.cost_source);
      return index;
    });
    expect(positions.every((index) => index >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));

    // The JSON also carries the exact time of the last event and the elapsed milliseconds.
    expect(document.rows.map((row) => [row.last_event_at, row.elapsed_ms])).toEqual([
      ['2026-03-01T11:55:00.000Z', 5 * MINUTE],
      ['2026-03-01T10:00:00.000Z', 2 * HOUR],
      ['2026-02-28T12:00:00.000Z', DAY],
    ]);
  });
});

describe('factory status: a run whose process is gone', () => {
  test('a run still stored in a phase whose process is gone or no longer matches is listed as stale, the event log and run folders are unchanged, and the stored status is not rewritten to interrupted', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-123', ticket: 'FE-123', status: 'building', lastEventAgoMs: 10 * MINUTE, process: 'recycled' });
    fx.addRun({ runId: 'run-124', ticket: 'FE-124', status: 'planning', lastEventAgoMs: 20 * MINUTE, process: 'gone' });
    fx.addRun({ runId: 'run-125', ticket: 'FE-125', status: 'gating', lastEventAgoMs: 30 * MINUTE, process: 'live' });
    fx.freeze();
    const before = fx.snapshot();
    const signal = vi.spyOn(process, 'kill');

    const json = await statusCli(fx, ['--json']);
    const text = await statusCli(fx, []);

    expect(json.exitCode, json.stderr).toBe(0);
    expect(text.exitCode, text.stderr).toBe(0);
    const rows = rowsOf(json);
    const byTicket = rows.map((row) => [row.ticket, row.status, row.stale] as const).sort((a, b) => a[0].localeCompare(b[0]));
    expect(byTicket).toEqual([
      ['FE-123', 'building', true],
      ['FE-124', 'planning', true],
      ['FE-125', 'gating', false],
    ]);
    expect(linesWith(text.stdout, 'FE-123')[0]).toContain('stale');
    expect(linesWith(text.stdout, 'FE-124')[0]).toContain('stale');
    expect(linesWith(text.stdout, 'FE-125')[0]).not.toContain('stale');

    // Nothing was written: files, modes, mtimes and every table are as they were.
    expect(fx.snapshot()).toEqual(before);
    expect(fx.reader.query('SELECT run_id, status FROM runs ORDER BY run_id')).toEqual([
      { run_id: 'run-123', status: 'building' },
      { run_id: 'run-124', status: 'planning' },
      { run_id: 'run-125', status: 'gating' },
    ]);
    expect(fx.reader.query("SELECT id FROM events WHERE status = 'interrupted'")).toEqual([]);
    // No pid was signalled.
    expect(signal).not.toHaveBeenCalled();
  });
});

describe('factory status FE-123', () => {
  test("factory status FE-123 lists only that ticket's runs", async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-a', ticket: 'FE-123', status: 'passed', lastEventAgoMs: 2 * HOUR });
    fx.addRun({ runId: 'run-b', ticket: 'FE-123', repo: 'example-other', status: 'passed', lastEventAgoMs: 3 * HOUR });
    fx.addRun({ runId: 'run-c', ticket: 'FE-123', status: 'building', lastEventAgoMs: 4 * HOUR, process: 'live' });
    fx.addRun({ runId: 'run-d', ticket: 'FE-124', status: 'building', lastEventAgoMs: MINUTE, process: 'live' });
    fx.addRun({ runId: 'run-e', ticket: 'FE-125', status: 'passed', lastEventAgoMs: MINUTE });

    const json = await statusCli(fx, ['FE-123', '--json']);
    const text = await statusCli(fx, ['FE-123']);

    expect(json.exitCode, json.stderr).toBe(0);
    expect(rowsOf(json).map((row) => row.run_id)).toEqual(['run-c', 'run-a', 'run-b']);
    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).toContain('FE-123');
    expect(text.stdout).not.toContain('FE-124');
    expect(text.stdout).not.toContain('FE-125');
  });

  test('factory status --json shows a reproducing run as reproducing', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-e', ticket: 'FE-123', flow: 'E', status: 'reproducing', lastEventAgoMs: MINUTE, process: 'live' });

    const json = await statusCli(fx, ['FE-123', '--json']);

    expect(json.exitCode, json.stderr).toBe(0);
    expect(rowsOf(json)[0]).toMatchObject({ ticket: 'FE-123', flow: 'E', status: 'reproducing' });
  });

  test('a ticket with no runs exits 0 with an empty list', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);

    const run = await statusCli(fx, ['FE-999', '--json']);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(rowsOf(run)).toEqual([]);
  });
});

describe('factory status is read-only and needs no preflight, CLI or network', () => {
  test('factory status opens the event log read-only, runs no preflight, and starts no agent CLI', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);
    fx.addRun({ runId: 'run-124', ticket: 'FE-124', status: 'planning', lastEventAgoMs: MINUTE, process: 'gone' });
    // Stand-ins for every CLI the factory could start. Each one leaves a mark if it is ever run.
    const bin = join(makeTempHome(), 'bin');
    const marker = join(makeTempHome(), 'started.log');
    mkdirSync(bin);
    for (const name of ['agent', 'cursor-agent', 'opencode', 'copilot', 'acli', 'gh']) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> "${marker}"\nexit 1\n`, { mode: 0o755 });
    }
    prependToPath(bin);
    const network = vi.spyOn(globalThis, 'fetch');
    // The home has no config and no repos folder, and the modes are looser than a writable open would leave them.
    fx.freeze();
    const before = fx.snapshot();

    const run = await statusCli(fx, ['--json']);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(rowsOf(run)).toHaveLength(4);
    expect(existsSync(marker)).toBe(false);
    expect(network).not.toHaveBeenCalled();
    // A writable open would re-tighten the modes, add to the WAL or migrate; a preflight would add events.
    expect(fx.snapshot()).toEqual(before);
  });

  test('when factory.db is missing, status exits 0 with an empty list and creates no file', async () => {
    const sb = eventLogSandbox();
    pointEnvAt(sb);
    const before = readdirSync(sb.tmp);

    const json = await runCapture(['status', '--json'], { cwd: sb.tmp });
    const text = await runCapture(['status'], { cwd: sb.tmp });
    const one = await runCapture(['status', 'FE-123', '--json'], { cwd: sb.tmp });

    expect(json.exitCode, json.stderr).toBe(0);
    expect(parseEnvelope(json).data).toEqual({ schema_version: 1, rows: [] });
    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout.trim()).not.toBe('');
    expect(one.exitCode, one.stderr).toBe(0);
    expect(rowsOf(one)).toEqual([]);
    expect(existsSync(sb.home)).toBe(false);
    expect(existsSync(sb.dbPath)).toBe(false);
    expect(readdirSync(sb.tmp)).toEqual(before);
  });

  test('help and status skip the git version check', async () => {
    const sb = eventLogSandbox();
    pointEnvAt(sb);
    const runGitVersion = vi.fn(async (): Promise<string> => {
      throw new Error('git must not be started');
    });

    const help = await runCapture(['help'], { runGitVersion });
    const status = await runCapture(['status'], { runGitVersion, cwd: sb.tmp });

    expect(help.exitCode, help.stderr).toBe(0);
    expect(status.exitCode, status.stderr).toBe(0);
    expect(runGitVersion).not.toHaveBeenCalled();
  });

  /** A db with only a `meta` table holding `schema_version`, as the event-log tests write one. */
  async function refusedForSchema(version: number): Promise<void> {
    const sb = eventLogSandbox();
    pointEnvAt(sb);
    mkdirSync(sb.home, { recursive: true });
    const raw = openRaw(sb.dbPath);
    raw.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    raw.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(version));
    raw.close();
    const before = snapshotTree(sb.home);
    const bytes = readFileSync(sb.dbPath);

    const run = await runCapture(['status', '--json'], { cwd: sb.tmp });

    const envelope = parseEnvelope(run);
    expect(run.exitCode).toBe(4);
    expect(envelope.errors[0]?.code).toBe(version < 1 ? 'db_schema_older' : 'db_schema_newer');
    expect(envelope.errors[0]?.where).toBe(sb.dbPath);
    expect(envelope.errors[0]?.next).toBeTruthy();
    expect(snapshotTree(sb.home)).toEqual(before);
    expect(readFileSync(sb.dbPath).equals(bytes)).toBe(true);
  }

  test('a database with an older schema is refused as db_schema_older and nothing is written', () => refusedForSchema(0));

  test('a database with a newer schema is refused as db_schema_newer and nothing is written', () => refusedForSchema(6));

  test('factory status FE-123 on a breach or abandoned run never prints factory approve', async () => {
    const route = {
      flow: 'A',
      tier: 'T1',
      size: 'S',
      clarity: 'clear',
      ui_involvement: 'none',
      contract_need: 'none',
      rule: 'risk',
      decision: 'accept',
      reason: 'example',
      next: 'factory approve FE-123',
      paths: [] as string[],
    };
    const fx = statusFixture();
    fx.addRun({ runId: 'run-breach', ticket: 'FE-123', status: 'breach', lastEventAgoMs: HOUR });
    fx.log.appendEvent({ run_id: 'run-breach', type: 'route', started_at: iso(NOW), payload: route });
    fx.addRun({ runId: 'run-abandoned', ticket: 'FE-123', repo: 'example-other', status: 'abandoned', lastEventAgoMs: 2 * HOUR });
    fx.log.appendEvent({ run_id: 'run-abandoned', type: 'route', started_at: iso(NOW - HOUR), payload: route });

    const ended = await statusCli(fx, ['FE-123']);

    expect(ended.exitCode, ended.stderr).toBe(0);
    expect(ended.stdout).not.toContain('factory approve');
    expect(ended.stdout).toContain('FE-123  breach  rule: risk\nNext: factory run FE-123');
    expect(ended.stdout).toContain('FE-123  abandoned  rule: risk\nNext: factory run FE-123');

    const passed = statusFixture();
    passed.addRun({ runId: 'run-passed', ticket: 'FE-123', status: 'passed', lastEventAgoMs: HOUR });
    passed.log.appendEvent({ run_id: 'run-passed', type: 'route', started_at: iso(NOW), payload: route });

    const done = await statusCli(passed, ['FE-123']);

    expect(done.exitCode, done.stderr).toBe(0);
    expect(done.stdout).not.toContain('Next:');
  });

  test('a run that a newer run of the ticket replaced has no next step (FAC-354)', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-replaced', ticket: 'FE-123', status: 'abandoned', lastEventAgoMs: 2 * HOUR });
    fx.log.appendEvent({ run_id: 'run-replaced', type: 'route', started_at: iso(NOW - HOUR), payload: APPROVE_ROUTE });
    fx.addRun({ runId: 'run-passed', ticket: 'FE-123', status: 'passed', lastEventAgoMs: MINUTE });

    const { stdout } = await statusCli(fx, ['FE-123']);

    expect(stdout).toContain(`FE-123  abandoned  rule: ${APPROVE_ROUTE.rule}`);
    expect(stdout).not.toContain('Next:');
  });
});

const APPROVE_ROUTE = {
  flow: 'A',
  tier: 'T1',
  size: 'S',
  clarity: 'clear',
  ui_involvement: 'none',
  contract_need: 'none',
  rule: 'default:A+tier:T1',
  decision: 'accept',
  reason: 'example',
  next: 'factory approve FE-123',
  paths: [] as string[],
};

describe('factory status next action when the plan never finished', () => {
  test('factory status FE-123 on a needs_human run with no run_stop does not offer factory approve', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-human', ticket: 'FE-123', status: 'needs_human', lastEventAgoMs: HOUR });
    fx.log.appendEvent({ run_id: 'run-human', type: 'route', started_at: iso(NOW), payload: APPROVE_ROUTE });

    const text = await statusCli(fx, ['FE-123']);
    const json = await statusCli(fx, ['FE-123', '--json']);

    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).not.toContain('factory approve FE-123');
    expect(text.stdout).toContain(
      'FE-123  needs_human  rule: default:A+tier:T1\nNext: Read why the run stopped, then factory abandon FE-123 or factory plan FE-123',
    );
    expect(json.exitCode, json.stderr).toBe(0);
    expect(rowsOf(json).map((row) => row.next)).toEqual([
      'Read why the run stopped, then factory abandon FE-123 or factory plan FE-123',
    ]);
  });

  test('factory status FE-123 while planning does not offer factory approve', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-plan', ticket: 'FE-123', status: 'planning', lastEventAgoMs: MINUTE, process: 'live' });
    fx.log.appendEvent({ run_id: 'run-plan', type: 'route', started_at: iso(NOW), payload: APPROVE_ROUTE });

    const text = await statusCli(fx, ['FE-123']);

    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).not.toContain('Next: factory approve FE-123');
    expect(text.stdout).toContain('FE-123  planning  rule: default:A+tier:T1\nNext: Wait for the plan step to finish.');
  });

  test('factory status FE-123 on an awaiting_approval run with no run_stop still offers factory approve', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-wait', ticket: 'FE-123', status: 'awaiting_approval', lastEventAgoMs: HOUR });
    fx.log.appendEvent({ run_id: 'run-wait', type: 'route', started_at: iso(NOW), payload: APPROVE_ROUTE });

    const text = await statusCli(fx, ['FE-123']);

    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).toContain('FE-123  awaiting_approval  rule: default:A+tier:T1\nNext: factory approve FE-123');
  });

  test('factory status FE-123 on a planning cost_missing run_stop names abandon, not resume', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-cost', ticket: 'FE-123', status: 'cost_missing', lastEventAgoMs: HOUR });
    fx.log.appendEvent({ run_id: 'run-cost', type: 'route', started_at: iso(NOW), payload: APPROVE_ROUTE });
    fx.log.appendEvent({
      run_id: 'run-cost',
      type: 'run_stop',
      status: 'cost_missing',
      started_at: iso(NOW),
      payload: {
        next: 'Step plan did not report: tokens. Nothing was counted as zero. Fix the usage the CLI reports or the rate_table entry for test-model. Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.',
      },
    });

    const text = await statusCli(fx, ['FE-123']);
    const json = await statusCli(fx, ['FE-123', '--json']);

    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).toContain('factory abandon FE-123');
    expect(text.stdout).not.toContain('factory resume FE-123');
    expect(json.exitCode, json.stderr).toBe(0);
    expect(rowsOf(json)[0]?.next).toContain('factory abandon FE-123');
  });

  test('factory status FE-123 on a timeout run with no plan.md does not offer factory approve', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-timeout', ticket: 'FE-123', status: 'timeout', lastEventAgoMs: HOUR });
    fx.log.appendEvent({ run_id: 'run-timeout', type: 'route', started_at: iso(NOW), payload: APPROVE_ROUTE });

    const text = await statusCli(fx, ['FE-123']);
    const json = await statusCli(fx, ['FE-123', '--json']);

    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).not.toContain('factory approve');
    expect(json.exitCode, json.stderr).toBe(0);
    expect(rowsOf(json)[0]?.next ?? '').not.toContain('factory approve');
  });

  test('a stored needs_human run_stop is the next line, and a killed run with only a route has no approve hint', async () => {
    const stored = statusFixture();
    stored.addRun({ runId: 'run-stored', ticket: 'FE-123', status: 'needs_human', lastEventAgoMs: HOUR });
    stored.log.appendEvent({ run_id: 'run-stored', type: 'route', started_at: iso(NOW), payload: APPROVE_ROUTE });
    stored.log.appendEvent({
      run_id: 'run-stored',
      type: 'run_stop',
      status: 'needs_human',
      started_at: iso(NOW),
      payload: { next: 'The plan step failed (exit_nonzero).' },
    });

    const kept = await statusCli(stored, ['FE-123', '--json']);

    expect(kept.exitCode, kept.stderr).toBe(0);
    expect(rowsOf(kept)[0]?.next).toBe('The plan step failed (exit_nonzero).');

    const killed = statusFixture();
    killed.addRun({ runId: 'run-killed', ticket: 'FE-123', status: 'killed', lastEventAgoMs: HOUR });
    killed.log.appendEvent({ run_id: 'run-killed', type: 'route', started_at: iso(NOW), payload: APPROVE_ROUTE });

    const stopped = await statusCli(killed, ['FE-123']);

    expect(stopped.exitCode, stopped.stderr).toBe(0);
    expect(stopped.stdout).toContain('FE-123  killed  rule: default:A+tier:T1');
    expect(stopped.stdout).not.toContain('factory approve');
    expect(stopped.stdout).not.toContain('Next:');
  });
});

describe('factory status treats a live worker with a multi-line prompt as live', () => {
  const command = 'cursor-agent --print line one\nline two of the prompt';

  test('a planning run whose recorded command holds a multi-line prompt is not stale while that pid is alive', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-live', ticket: 'FE-123', status: 'planning', lastEventAgoMs: MINUTE });
    fx.log.appendProcess({ run_id: 'run-live', step: 'plan', pid: 4242, command, start_time: 'start of 4242' });
    fx.processTable.record({ pid: 4242, command, startedAt: NOW, startTime: 'start of 4242' });

    const text = await statusCli(fx, ['FE-123']);
    const json = await statusCli(fx, ['FE-123', '--json']);

    expect(text.exitCode, text.stderr).toBe(0);
    expect(linesWith(text.stdout, 'FE-123')[0]).toContain('planning');
    expect(linesWith(text.stdout, 'FE-123')[0]).not.toContain('stale');
    expect(json.exitCode, json.stderr).toBe(0);
    expect(rowsOf(json).map((row) => [row.status, row.stale])).toEqual([['planning', false]]);
  });

  test('the same planning run is stale when that pid is gone, and a finished run stays not stale', async () => {
    const gone = statusFixture();
    gone.addRun({ runId: 'run-gone', ticket: 'FE-123', status: 'planning', lastEventAgoMs: MINUTE });
    gone.log.appendProcess({ run_id: 'run-gone', step: 'plan', pid: 4242, command, start_time: 'start of 4242' });

    const missing = await statusCli(gone, ['FE-123', '--json']);
    const missingText = await statusCli(gone, ['FE-123']);

    expect(missing.exitCode, missing.stderr).toBe(0);
    expect(rowsOf(missing).map((row) => [row.status, row.stale])).toEqual([['planning', true]]);
    expect(linesWith(missingText.stdout, 'FE-123')[0]).toContain('planning (stale)');

    const done = statusFixture();
    done.addRun({ runId: 'run-done', ticket: 'FE-123', status: 'passed', lastEventAgoMs: HOUR });
    done.log.appendProcess({ run_id: 'run-done', step: 'plan', pid: 4242, command, start_time: 'start of 4242' });

    const finished = await statusCli(done, ['FE-123', '--json']);

    expect(finished.exitCode, finished.stderr).toBe(0);
    expect(rowsOf(finished).map((row) => row.stale)).toEqual([false]);
  });
});

describe('factory status --json writes nothing to stderr on success', () => {
  test('a recorded run of FE-123 prints one JSON document and leaves stderr empty', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-123', ticket: 'FE-123', status: 'passed', lastEventAgoMs: HOUR });

    const run = await statusCli(fx, ['FE-123', '--json']);

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(parseEnvelope(run).ok).toBe(true);
    expect(rowsOf(run)[0]?.ticket).toBe('FE-123');
  });

  test('an invalid ticket key still writes the error message to stderr', async () => {
    const fx = statusFixture();

    const run = await statusCli(fx, ['bad key', '--json']);

    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain('The ticket "bad key" is not a Jira work item key such as FE-123.');
    expect(parseEnvelope(run).ok).toBe(false);
    expect(parseEnvelope(run).errors[0]?.message).toBe('The ticket "bad key" is not a Jira work item key such as FE-123.');
  });

  test('factory status without --json still prints the table header TICKET on stdout', async () => {
    const fx = statusFixture();
    fx.addRun({ runId: 'run-123', ticket: 'FE-123', status: 'passed', lastEventAgoMs: HOUR });

    const run = await statusCli(fx, ['FE-123']);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toContain('TICKET');
  });
});

describe('factory status usage', () => {
  test('help lists status with an optional ticket', async () => {
    const help = await runCapture(['help']);

    expect(help.exitCode, help.stderr).toBe(0);
    expect(linesWith(help.stdout, 'status [ticket]')).toHaveLength(1);
  });

  test('a second ticket is refused with exit 2 and a message about the ticket, and a plain factory status still answers', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);

    const refused = await statusCli(fx, ['FE-123', 'FE-124', '--json']);
    const plain = await statusCli(fx, ['--json']);

    const envelope = parseEnvelope(refused);
    expect(refused.exitCode).toBe(2);
    expect(envelope.errors[0]?.code).toBe('invalid_usage');
    expect(envelope.errors[0]?.message.toLowerCase()).toContain('ticket');
    expect(envelope.errors[0]?.next).toBeTruthy();
    expect(plain.exitCode, plain.stderr).toBe(0);
  });

  test('an unknown flag is refused with exit 2 and names the flag, and a plain factory status still answers', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);

    const refused = await statusCli(fx, ['--frob', '--json']);
    const plain = await statusCli(fx, ['--json']);

    const envelope = parseEnvelope(refused);
    expect(refused.exitCode).toBe(2);
    expect(envelope.errors[0]?.code).toBe('unknown_flag');
    expect(envelope.errors[0]?.message).toContain('--frob');
    expect(plain.exitCode, plain.stderr).toBe(0);
  });

  test('a ticket that is not a slug is refused with exit 2 and a message about the ticket', async () => {
    const fx = statusFixture();
    seedThreeRuns(fx);

    const run = await statusCli(fx, ['../FE-123', '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode).toBe(2);
    expect(envelope.errors[0]?.code).toBe('ticket_invalid');
    expect(envelope.errors[0]?.message.toLowerCase()).toContain('ticket');
    expect(envelope.errors[0]?.next).toBeTruthy();
  });
});
