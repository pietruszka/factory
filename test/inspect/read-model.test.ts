import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog, type EventLog } from '../../src/event-log/open.js';
import type { RunInput } from '../../src/event-log/schema.js';
import { createFakeProcessTable, type FakeProcessTable } from '../../src/ports/process-table.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, openRaw, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { aliveProcess, cleanupStatusTest, pointEnvAt } from '../support/status.js';

const EN_DASH = '\u2013';

function emptyUsage() {
  return {
    cost: EN_DASH,
    detail: null,
    reported_usd: 0,
    estimated_usd: 0,
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    reasoning_tokens: null,
    context_used: null,
    context_window: null,
  };
}

afterEach(async () => {
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function openLog(sb: EventLogSandbox, start = '2026-03-01T12:00:00.000Z'): { deps: FakeDeps; log: EventLog } {
  const deps = createFakeDeps({ start: Date.parse(start) });
  return { deps, log: track(openEventLog({ env: sb.env, deps })) };
}

function addRun(
  log: EventLog,
  fields: { runId: string; ticket: string; status: RunInput['status']; startedAt: string },
): void {
  log.insertRun(
    runInput({
      run_id: fields.runId,
      ticket: fields.ticket,
      repo: 'example-frontend',
      flow: 'A',
      status: fields.status,
      started_at: fields.startedAt,
    }),
  );
}

function addStatus(log: EventLog, runId: string, status: RunInput['status'], at: string): void {
  log.appendEvent({
    run_id: runId,
    type: 'run_status',
    started_at: at,
    status,
    payload: { from: status, to: status },
  });
}

function addUsage(
  log: EventLog,
  runId: string,
  at: string,
  cost: { usd: number; source: 'reported' | 'estimated' },
): void {
  log.appendEvent({
    run_id: runId,
    type: 'usage',
    started_at: at,
    cost_usd: cost.usd,
    usage_source: cost.source,
  });
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

async function start(processTable: FakeProcessTable, deps?: FakeDeps): Promise<number> {
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand(deps === undefined ? { processTable } : { processTable, deps }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  return listenInfo(server).port;
}

function httpGet(port: number, path: string): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('inspect read model', () => {
  test('lists every run, newest last event first, phase included', async () => {
    const sb = home();
    const { log } = openLog(sb);
    const table = createFakeProcessTable();
    const runs = [
      ['run-fin-new', 'FE-401', 'passed', '2026-03-04T00:00:00.000Z'],
      ['run-fin-mid', 'FE-402', 'passed', '2026-03-03T00:00:00.000Z'],
      ['run-fin-old', 'FE-403', 'passed', '2026-03-02T00:00:00.000Z'],
      ['run-phase', 'FE-404', 'building', '2026-03-01T00:00:00.000Z'],
    ] as const;
    for (const [runId, ticket, status, at] of runs) {
      addRun(log, { runId, ticket, status, startedAt: '2026-02-01T00:00:00.000Z' });
      addStatus(log, runId, status, at);
    }
    log.appendProcess({
      run_id: 'run-phase',
      step: 'implement',
      pid: 4242,
      command: 'agent --example-flag run-phase',
      started_at: '2026-03-01T00:00:00.000Z',
      start_time: 'start of 4242',
    });
    table.record({ pid: 4242, command: 'agent --example-flag run-phase', startedAt: 0, startTime: 'start of 4242' });
    log.close();

    const body = (await httpGet(await start(table), '/api/list')).body as { runs: { run_id: string }[] };

    expect(body.runs.map((run) => run.run_id)).toEqual([
      'run-fin-new',
      'run-fin-mid',
      'run-fin-old',
      'run-phase',
    ]);
  });

  test('cost text follows the priced rows and names a partial sum', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-mix', ticket: 'FE-601', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addUsage(log, 'run-mix', '2026-03-04T00:00:00.000Z', { usd: 1, source: 'reported' });
    addUsage(log, 'run-mix', '2026-03-04T00:00:01.000Z', { usd: 0.25, source: 'estimated' });
    addRun(log, { runId: 'run-rep', ticket: 'FE-602', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addUsage(log, 'run-rep', '2026-03-03T00:00:00.000Z', { usd: 1.5, source: 'reported' });
    addRun(log, { runId: 'run-none', ticket: 'FE-603', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addStatus(log, 'run-none', 'passed', '2026-03-02T00:00:00.000Z');
    addRun(log, { runId: 'run-part', ticket: 'FE-604', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addUsage(log, 'run-part', '2026-03-01T00:00:00.000Z', { usd: 1, source: 'reported' });
    addStatus(log, 'run-part', 'passed', '2026-03-01T00:00:01.000Z');
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/list')).body;
    const runs = (body as { runs: { run_id: string; cost: string }[] }).runs;

    expect(runs.map((run) => [run.run_id, run.cost])).toEqual([
      ['run-mix', '$1.25 reported + est.'],
      ['run-rep', '$1.50 reported'],
      ['run-none', EN_DASH],
      ['run-part', '≥ $1.00 reported'],
    ]);
  });

  test('the run list and the run page show the same duration and cost', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-stop', ticket: 'FE-605', status: 'passed', startedAt: '2026-03-01T10:00:00.000Z' });
    log.updateRunStatus('run-stop', 'passed', '2026-03-01T11:00:00.000Z');
    addStatus(log, 'run-stop', 'timeout', '2026-03-01T10:10:00.000Z');
    addStatus(log, 'run-stop', 'building', '2026-03-01T10:40:00.000Z');
    addUsage(log, 'run-stop', '2026-03-01T10:41:00.000Z', { usd: 1, source: 'reported' });
    addUsage(log, 'run-stop', '2026-03-01T10:42:00.000Z', { usd: 0.25, source: 'estimated' });
    log.appendEvent({ run_id: 'run-stop', type: 'usage', started_at: '2026-03-01T10:43:00.000Z' });
    addRun(log, { runId: 'run-bad', ticket: 'FE-606', status: 'passed', startedAt: '2026-03-01T10:00:00.000Z' });
    log.close();
    openRaw(sb.dbPath).prepare("UPDATE runs SET started_at = 'not a time' WHERE run_id = 'run-bad'").run();

    const port = await start(createFakeProcessTable());
    const list = (await httpGet(port, '/api/list')).body as { runs: { run_id: string }[] };

    for (const [runId, shown] of [
      ['run-stop', { duration: '30m 0s', cost: '≥ $1.25 reported + est.' }],
      ['run-bad', { duration: 'not finished (no end time recorded)', cost: EN_DASH }],
    ] as const) {
      expect(list.runs.find((run) => run.run_id === runId)).toMatchObject(shown);
      expect((await httpGet(port, `/api/runs/${runId}`)).body).toMatchObject({ run: shown });
    }
  });

  test('a stored reported zero is $0.00 reported', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-zero', ticket: 'FE-610', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addUsage(log, 'run-zero', '2026-03-01T00:00:00.000Z', { usd: 0, source: 'reported' });
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/list')).body;
    const runs = (body as { runs: { cost: string }[] }).runs;

    expect(runs.map((run) => run.cost)).toEqual(['$0.00 reported']);
  });

  test('an estimated-only sum is est.', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-est', ticket: 'FE-611', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addUsage(log, 'run-est', '2026-03-01T00:00:00.000Z', { usd: 0.25, source: 'estimated' });
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/list')).body;
    const runs = (body as { runs: { cost: string }[] }).runs;

    expect(runs.map((run) => run.cost)).toEqual(['$0.25 est.']);
  });

  test('a phase run whose only process fails stillMatches is stale and the stored status stays', async () => {
    const sb = home();
    const { log } = openLog(sb);
    const table = createFakeProcessTable();
    const command = 'agent --example-flag run-stale';
    addRun(log, { runId: 'run-stale', ticket: 'FE-701', status: 'building', startedAt: '2026-02-01T00:00:00.000Z' });
    addStatus(log, 'run-stale', 'building', '2026-03-01T00:00:00.000Z');
    log.appendProcess({ run_id: 'run-stale', step: 'implement', pid: 4242, command, started_at: '2026-03-01T00:00:00.000Z', start_time: 'start of 4242' });
    table.record({ pid: 4242, command, startedAt: 0, startTime: 'start of 4242' });
    table.plantRecycledPid(4242, 'sleep 100');
    log.close();

    const reply = await httpGet(await start(table), '/api/list');
    const raw = openRaw(sb.dbPath, { readOnly: true });
    const stored = raw.prepare("SELECT status FROM runs WHERE run_id = 'run-stale'").get()?.status;
    const runs = (reply.body as { runs: { run_id: string; status: string; stale: boolean }[] }).runs;

    expect(runs).toHaveLength(1);
    expect(runs[0]?.run_id).toBe('run-stale');
    expect(runs[0]?.stale).toBe(true);
    expect(runs[0]?.status).toBe('building');
    expect(stored).toBe('building');
  });

  test('a gate payload of { is the gap events.7.payload and the ticket is still there', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-131', ticket: 'FE-131', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    openRaw(sb.dbPath)
      .prepare(
        "INSERT INTO events (id, run_id, type, started_at, payload_json) VALUES (7, 'run-131', 'gate', '2026-03-01T12:00:00.000Z', '{')",
      )
      .run();
    log.close();
    const port = await start(createFakeProcessTable());

    const detail = await httpGet(port, '/api/runs/run-131');
    const events = await httpGet(port, '/api/runs/run-131/events');

    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ run: { ticket: 'FE-131', gaps: ['events.7.payload', 'runs/example-frontend/FE-131'] } });
    expect(events.status).toBe(200);
    expect(events.body).toEqual({
      schema_version: 1,
      events: [
        {
          id: 7,
          type: 'gate',
          step: null,
          role: null,
          started_at: '2026-03-01T12:00:00.000Z',
          ended_at: null,
          payload: null,
          payload_raw: '{',
          status: null,
          input_tokens: null,
          output_tokens: null,
          cost: EN_DASH,
        },
      ],
    });
  });

  test('an older gate event with a null ended_at is returned with ended_at null', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-old', ticket: 'FE-136', status: 'passed', startedAt: '2026-12-01T00:00:00.000Z' });
    log.appendEvent({
      run_id: 'run-old',
      type: 'gate',
      started_at: '2026-12-01T00:00:00.000Z',
      status: 'ok',
      payload: { command: 'npm test', exit_code: 0, timed_out: false, log_path: 'evidence/gates/test-1.log' },
    });
    log.close();

    const events = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-old/events');

    expect(events.status).toBe(200);
    expect(events.body).toMatchObject({
      schema_version: 1,
      events: [{ type: 'gate', started_at: '2026-12-01T00:00:00.000Z', ended_at: null }],
    });
  });

  test('a stored gate event includes ended_at', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-span', ticket: 'FE-136', status: 'passed', startedAt: '2026-12-01T00:00:00.000Z' });
    log.appendEvent({
      run_id: 'run-span',
      type: 'gate',
      started_at: '2026-12-01T00:00:00.000Z',
      ended_at: '2026-12-01T00:00:53.000Z',
      status: 'ok',
      payload: { command: 'npm test', exit_code: 0, timed_out: false, log_path: 'evidence/gates/test-1.log' },
    });
    log.close();

    const events = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-span/events');

    expect(events.status).toBe(200);
    expect(events.body).toMatchObject({
      schema_version: 1,
      events: [{ type: 'gate', ended_at: '2026-12-01T00:00:53.000Z' }],
    });
  });

  test('a finished step with no ended_at is steps.implement.ended_at', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-gap', ticket: 'FE-160', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    log.upsertStep({
      run_id: 'run-gap',
      step: 'implement',
      role: 'builder',
      status: 'done',
      started_at: '2026-03-01T10:00:00.000Z',
    });
    log.upsertStep({
      run_id: 'run-gap',
      step: 'build',
      status: 'running',
      started_at: '2026-03-01T10:05:00.000Z',
    });
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/runs/run-gap')).body as {
      run: { gaps: string[]; steps: unknown[] };
    };

    expect(body.run.gaps).toEqual(['steps.implement.ended_at', 'runs/example-frontend/FE-160']);
    expect(body.run.steps).toEqual([
      {
        step: 'implement',
        attempt: 1,
        role: 'builder',
        model: null,
        purpose: null,
        exit_reason: null,
        status: 'done',
        started_at: '2026-03-01T10:00:00.000Z',
        ended_at: null,
        usage: emptyUsage(),
      },
      {
        step: 'build',
        attempt: 1,
        role: null,
        model: null,
        purpose: null,
        exit_reason: null,
        status: 'running',
        started_at: '2026-03-01T10:05:00.000Z',
        ended_at: null,
        usage: emptyUsage(),
      },
    ]);
  });

  test('detail returns the step, the process, the approval and the outcome', async () => {
    const sb = home();
    const { log } = openLog(sb, '2026-03-01T11:30:00.000Z');
    addRun(log, { runId: 'run-detail', ticket: 'FE-145', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addStatus(log, 'run-detail', 'passed', '2026-03-01T12:00:00.000Z');
    log.upsertStep({
      run_id: 'run-detail',
      step: 'implement',
      role: 'builder',
      status: 'done',
      started_at: '2026-03-01T10:00:00.000Z',
      ended_at: '2026-03-01T11:00:00.000Z',
    });
    const process = log.appendProcess({
      run_id: 'run-detail',
      step: 'implement',
      pid: 4242,
      command: 'agent --example-flag run-detail',
      started_at: '2026-03-01T10:00:00.000Z',
    });
    log.endProcess(process.id);
    log.appendApproval({
      run_id: 'run-detail',
      plan_hash: 'abc',
      approver: 'owner',
      client: 'cli',
      approved_at: '2026-03-01T11:00:00.000Z',
    });
    log.appendOutcome({
      run_id: 'run-detail',
      outcome: 'accepted',
      reason: 'style',
      recorded_at: '2026-03-01T12:00:00.000Z',
    });
    log.close();

    const body = (await httpGet(
      await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-02-01T00:00:00.000Z') })),
      '/api/runs/run-detail',
    )).body;

    expect(body).toEqual({
      schema_version: 1,
      run: {
        run_id: 'run-detail',
        ticket: 'FE-145',
        repo: 'example-frontend',
        review: null,
        flow: 'A',
        status: 'passed',
        last_event_at: '2026-03-01T12:00:00.000Z',
        cost: EN_DASH,
        stale: false,
        started_at: '2026-02-01T00:00:00.000Z',
        ended_at: null,
        tier: null,
        base_commit: 'abc1234',
        config_hash: '0123456789abcdef'.repeat(4),
        summary: null,
        pr: null,
        fix_loops: { count: 0, cap: 2 },
        // Its steps have tests of their own in flow-state.test.ts.
        flow_state: expect.objectContaining({ current: null, stop: null, route: null }),
        // passed is not a phase and ended_at is null, so the clock is not a duration.
        duration: 'not finished (no end time recorded)',
        approval_wait: null,
        approval_from: null,
        approved_line: null,
        approval_ended_at: null,
        marks: [],
        totals: emptyUsage(),
        steps: [
          {
            step: 'implement',
            attempt: 1,
            role: 'builder',
            model: null,
            purpose: null,
            exit_reason: null,
            status: 'done',
            started_at: '2026-03-01T10:00:00.000Z',
            ended_at: '2026-03-01T11:00:00.000Z',
            usage: emptyUsage(),
          },
        ],
        processes: [
          {
            pid: 4242,
            command: 'agent --example-flag run-detail',
            step: 'implement',
            started_at: '2026-03-01T10:00:00.000Z',
            ended_at: '2026-03-01T11:30:00.000Z',
          },
        ],
        approvals: [
          {
            plan_hash: 'abc',
            approver: 'owner',
            client: 'cli',
            approved_at: '2026-03-01T11:00:00.000Z',
          },
        ],
        outcomes: [
          {
            outcome: 'accepted',
            reason: 'style',
            recorded_at: '2026-03-01T12:00:00.000Z',
          },
        ],
        gaps: ['runs/example-frontend/FE-145'],
        lanes: [
          { source: 'event', id: 1, lane: null },
          { source: 'step', step: 'implement', attempt: 1, lane: 'builder' },
        ],
        worktree: null,
        run_folder: null,
        app_run: null,
        next_action: null,
      },
    });
  });

  test('since=4 returns events 5 then 6', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-since', ticket: 'FE-501', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    const raw = openRaw(sb.dbPath);
    raw.exec(
      `INSERT INTO events (id, run_id, type, started_at, payload_json) VALUES
        (4, 'run-since', 'usage', '2026-03-01T10:04:00.000Z', NULL),
        (5, 'run-since', 'usage', '2026-03-01T10:05:00.000Z', NULL),
        (6, 'run-since', 'usage', '2026-03-01T10:06:00.000Z', NULL)`,
    );
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/runs/run-since/events?since=4')).body;

    expect(body).toEqual({
      schema_version: 1,
      events: [
        { id: 5, type: 'usage', step: null, role: null, started_at: '2026-03-01T10:05:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: EN_DASH },
        { id: 6, type: 'usage', step: null, role: null, started_at: '2026-03-01T10:06:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: EN_DASH },
      ],
    });
  });

  test('events with no since are 4 then 5 then 6', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-since', ticket: 'FE-501', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    openRaw(sb.dbPath).exec(
      `INSERT INTO events (id, run_id, type, started_at, payload_json) VALUES
        (4, 'run-since', 'usage', '2026-03-01T10:04:00.000Z', NULL),
        (5, 'run-since', 'usage', '2026-03-01T10:05:00.000Z', NULL),
        (6, 'run-since', 'usage', '2026-03-01T10:06:00.000Z', NULL)`,
    );
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/runs/run-since/events')).body;

    expect(body).toEqual({
      schema_version: 1,
      events: [
        { id: 4, type: 'usage', step: null, role: null, started_at: '2026-03-01T10:04:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: EN_DASH },
        { id: 5, type: 'usage', step: null, role: null, started_at: '2026-03-01T10:05:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: EN_DASH },
        { id: 6, type: 'usage', step: null, role: null, started_at: '2026-03-01T10:06:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: EN_DASH },
      ],
    });
  });

  test('a since that is not a whole number returns no events', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-since', ticket: 'FE-501', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    openRaw(sb.dbPath).exec(
      "INSERT INTO events (id, run_id, type, started_at) VALUES (4, 'run-since', 'usage', '2026-03-01T10:04:00.000Z')",
    );
    log.close();

    const port = await start(createFakeProcessTable());
    const all = await httpGet(port, '/api/runs/run-since/events');
    const body = (await httpGet(port, '/api/runs/run-since/events?since=nope')).body;

    expect(all.body).toEqual({
      schema_version: 1,
      events: [{ id: 4, type: 'usage', step: null, role: null, started_at: '2026-03-01T10:04:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: EN_DASH }],
    });
    expect(body).toEqual({ schema_version: 1, events: [] });
  });

  test('a usage row returns status, tokens and cost', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-usage', ticket: 'FE-502', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    openRaw(sb.dbPath).exec(
      `INSERT INTO events (id, run_id, type, started_at, status, input_tokens, output_tokens, cost_usd, usage_source)
       VALUES (5, 'run-usage', 'usage', '2026-03-01T10:05:00.000Z', 'done', 92400, 6100, 0.21, 'estimated')`,
    );
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/runs/run-usage/events')).body;

    expect(body).toEqual({
      schema_version: 1,
      events: [
        {
          id: 5,
          type: 'usage',
          step: null,
          role: null,
          started_at: '2026-03-01T10:05:00.000Z',
          ended_at: null,
          payload: null,
          status: 'done',
          input_tokens: 92400,
          output_tokens: 6100,
          cost: '$0.21 est.',
        },
      ],
    });
  });

  test('duration leaves out time spent stopped', async () => {
    const sb = home();
    const { log } = openLog(sb);
    log.insertRun(runInput({
      run_id: 'run_0001',
      ticket: 'FE-123',
      repo: 'example-frontend',
      flow: 'A',
      status: 'needs_human',
      started_at: '2026-06-01T10:00:00.000Z',
      ended_at: '2026-06-01T11:06:52.000Z',
    }));
    log.appendEvent({
      run_id: 'run_0001',
      type: 'run_status',
      started_at: '2026-06-01T10:20:00.000Z',
      payload: { from: 'building', to: 'timeout' },
    });
    log.appendEvent({
      run_id: 'run_0001',
      type: 'run_status',
      started_at: '2026-06-01T10:57:00.000Z',
      payload: { from: 'timeout', to: 'building' },
    });
    log.appendEvent({
      run_id: 'run_0001',
      type: 'run_status',
      started_at: '2026-06-01T11:06:52.000Z',
      payload: { from: 'building', to: 'needs_human' },
    });
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/runs/run_0001')).body as {
      run: { duration: string };
    };

    expect(body.run.duration).toBe('29m 52s');
  });

  test('a resumed run in a phase grows from the server clock', async () => {
    const sb = home();
    const { log } = openLog(sb);
    log.insertRun(runInput({
      run_id: 'run_0001',
      ticket: 'FE-123',
      repo: 'example-frontend',
      flow: 'A',
      status: 'building',
      started_at: '2026-06-01T10:00:00.000Z',
      ended_at: '2026-06-01T10:20:00.000Z',
    }));
    log.appendEvent({
      run_id: 'run_0001',
      type: 'run_status',
      started_at: '2026-06-01T10:20:00.000Z',
      payload: { from: 'building', to: 'timeout' },
    });
    log.appendEvent({
      run_id: 'run_0001',
      type: 'run_status',
      started_at: '2026-06-01T10:57:00.000Z',
      payload: { from: 'timeout', to: 'building' },
    });
    const live = aliveProcess(log, 'run_0001', '2026-06-01T10:57:00.000Z');
    log.close();

    const body = (await httpGet(
      await start(live, createFakeDeps({ start: Date.parse('2026-06-01T11:00:00.000Z') })),
      '/api/runs/run_0001',
    )).body as { run: { duration: string } };

    expect(body.run.duration).toBe('23m 0s');
  });

  test('two verify-fail loops count as 2 on the run detail', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run_0001', ticket: 'FE-123', status: 'needs_human', startedAt: '2026-03-01T10:00:00.000Z' });
    log.appendEvent({ run_id: 'run_0001', type: 'loop', started_at: '2026-03-01T10:01:00.000Z', payload: { kind: 'verify_fail' } });
    log.appendEvent({ run_id: 'run_0001', type: 'loop', started_at: '2026-03-01T10:02:00.000Z', payload: { kind: 'verify_fail' } });
    log.close();

    const body = (await httpGet(await start(createFakeProcessTable()), '/api/runs/run_0001')).body as {
      run: { fix_loops: { count: number; cap: number } };
    };

    expect(body.run.fix_loops).toEqual({ count: 2, cap: 2 });
  });

  test('an unknown run id is a null run', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-1', ticket: 'FE-1', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    log.close();
    const port = await start(createFakeProcessTable());

    const missing = await httpGet(port, '/api/runs/missing');
    const known = await httpGet(port, '/api/runs/run-1');

    expect(missing.body).toEqual({ schema_version: 1, run: null });
    expect(known.body).toMatchObject({ run: { run_id: 'run-1', ticket: 'FE-1' } });
  });

  test('a committed row is visible while the writer is still open', async () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log, { runId: 'run-wal-old', ticket: 'FE-801', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addStatus(log, 'run-wal-old', 'passed', '2026-03-01T10:00:00.000Z');
    const port = await start(createFakeProcessTable());
    addRun(log, { runId: 'run-wal-new', ticket: 'FE-802', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
    addStatus(log, 'run-wal-new', 'passed', '2026-03-01T11:00:00.000Z');

    const body = (await httpGet(port, '/api/list')).body as { runs: { run_id: string }[] };

    expect(body.runs.map((run) => run.run_id)).toEqual(['run-wal-new', 'run-wal-old']);
    log.close();
  });
});
