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
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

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

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

async function start(processTable: FakeProcessTable): Promise<number> {
  const run = await runCapture(['inspect'], { commands: { inspect: createInspectCommand({ processTable }) } });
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

const ROUTE = {
  flow: 'A',
  tier: 'T1',
  size: 'S',
  clarity: 'clear',
  ui_involvement: 'none',
  contract_need: 'none',
  rule: 'example',
  decision: 'accept',
  reason: 'example',
  next: 'example',
  paths: [] as string[],
};

const GATE = { command: 'npm test', exit_code: 0, timed_out: false, log_path: 'evidence/gates/test-1.log' };
const VERIFIER = { verifier: 'ac_check', status: 'pass' };
const REVIEW = { verdict: 'approve', outcome: 'approve', problems: [] as string[] };
const STEP_AT = '2026-03-01T10:00:00.000Z';

function passed(log: EventLog, runId: string, ticket: string): void {
  addRun(log, { runId, ticket, status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
}

function runningStep(log: EventLog, runId: string, step: string, role: string): void {
  log.upsertStep({ run_id: runId, step, role, status: 'running', started_at: STEP_AT });
}

describe('inspector lanes', () => {
  test('route, gate and verifier events map to router, gates and verifiers', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-types', 'FE-210');
    log.appendEvent({ run_id: 'run-types', type: 'route', started_at: '2026-03-01T10:01:00.000Z', payload: ROUTE });
    log.appendEvent({ run_id: 'run-types', type: 'gate', started_at: '2026-03-01T10:02:00.000Z', payload: GATE });
    log.appendEvent({ run_id: 'run-types', type: 'verifier', started_at: '2026-03-01T10:03:00.000Z', payload: VERIFIER });
    log.appendEvent({
      run_id: 'run-types',
      type: 'gate',
      role: 'builder',
      started_at: '2026-03-01T10:04:00.000Z',
      payload: GATE,
    });
    log.close();

    const detail = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-types');
    const run = (detail.body as { run: { lanes: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(run.lanes).toEqual([
      { source: 'event', id: 1, lane: 'router' },
      { source: 'event', id: 2, lane: 'gates' },
      { source: 'event', id: 3, lane: 'verifiers' },
      { source: 'event', id: 4, lane: 'gates' },
    ]);
  });

  test('planner, builder and reviewer steps keep their lanes and a verifier step maps to verifiers', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-roles', 'FE-211');
    runningStep(log, 'run-roles', 'plan', 'planner');
    runningStep(log, 'run-roles', 'implement', 'builder');
    runningStep(log, 'run-roles', 'review-1', 'reviewer');
    runningStep(log, 'run-roles', 'verify-1', 'verifier');
    log.close();

    const detail = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-roles');
    const run = (detail.body as { run: { lanes: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(run.lanes).toEqual([
      { source: 'step', step: 'plan', attempt: 1, lane: 'planner' },
      { source: 'step', step: 'implement', attempt: 1, lane: 'builder' },
      { source: 'step', step: 'review-1', attempt: 1, lane: 'reviewer' },
      { source: 'step', step: 'verify-1', attempt: 1, lane: 'verifiers' },
    ]);
  });

  test('a builder fix step stays on builder when a gate event is in the same run', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-fix', 'FE-212');
    log.appendEvent({ run_id: 'run-fix', type: 'gate', started_at: '2026-03-01T10:01:00.000Z', payload: GATE });
    log.appendEvent({
      run_id: 'run-fix',
      type: 'usage',
      step: 'fix-1',
      attempt: 1,
      role: 'builder',
      started_at: '2026-03-01T10:02:00.000Z',
    });
    runningStep(log, 'run-fix', 'fix-1', 'builder');
    log.close();

    const detail = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-fix');
    const run = (detail.body as { run: { lanes: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(run.lanes).toEqual([
      { source: 'event', id: 1, lane: 'gates' },
      { source: 'event', id: 2, lane: 'builder' },
      { source: 'step', step: 'fix-1', attempt: 1, lane: 'builder' },
    ]);
  });

  test('an unknown event type and an unknown role stay on the event list with no lane', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-unknown', 'FE-213');
    log.appendEvent({ run_id: 'run-unknown', type: 'note', started_at: '2026-03-01T10:01:00.000Z' });
    log.appendEvent({
      run_id: 'run-unknown',
      type: 'usage',
      role: 'implementer',
      started_at: '2026-03-01T10:02:00.000Z',
    });
    log.close();

    const port = await start(createFakeProcessTable());
    const detail = await httpGet(port, '/api/runs/run-unknown');
    const events = await httpGet(port, '/api/runs/run-unknown/events');
    const run = (detail.body as { run: { lanes: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(events.body).toEqual({
      schema_version: 1,
      events: [
        { id: 1, type: 'note', step: null, role: null, started_at: '2026-03-01T10:01:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: '\u2013' },
        { id: 2, type: 'usage', step: null, role: 'implementer', started_at: '2026-03-01T10:02:00.000Z', ended_at: null, payload: null, status: null, input_tokens: null, output_tokens: null, cost: '\u2013' },
      ],
    });
    expect(run.lanes).toEqual([
      { source: 'event', id: 1, lane: null },
      { source: 'event', id: 2, lane: null },
    ]);
  });

  test('a route event and a builder step read as router and builder', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-ac6', 'FE-214');
    log.appendEvent({ run_id: 'run-ac6', type: 'route', started_at: '2026-03-01T10:01:00.000Z', payload: ROUTE });
    runningStep(log, 'run-ac6', 'implement', 'builder');
    log.close();

    const detail = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-ac6');
    const run = (detail.body as { run: { lanes: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(run.lanes).toEqual([
      { source: 'event', id: 1, lane: 'router' },
      { source: 'step', step: 'implement', attempt: 1, lane: 'builder' },
    ]);
  });

  test('a review event and the explorer read as reviewer', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-review', 'FE-215');
    log.appendEvent({ run_id: 'run-review', type: 'review', started_at: '2026-03-01T10:01:00.000Z', payload: REVIEW });
    log.appendEvent({ run_id: 'run-review', type: 'explorer', started_at: '2026-03-01T10:02:00.000Z', payload: { verdicts: [] } });
    runningStep(log, 'run-review', 'explore-1', 'explorer');
    log.close();

    const detail = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-review');
    const run = (detail.body as { run: { lanes: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(run.lanes).toEqual([
      { source: 'event', id: 1, lane: 'reviewer' },
      { source: 'event', id: 2, lane: 'reviewer' },
      { source: 'step', step: 'explore-1', attempt: 1, lane: 'reviewer' },
    ]);
  });

  test('loop events map by kind, and an unknown kind has no lane', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-loop', 'FE-216');
    log.appendEvent({ run_id: 'run-loop', type: 'loop', started_at: '2026-03-01T10:01:00.000Z', payload: { kind: 'revision' } });
    log.appendEvent({ run_id: 'run-loop', type: 'loop', started_at: '2026-03-01T10:02:00.000Z', payload: { kind: 'review' } });
    log.appendEvent({ run_id: 'run-loop', type: 'loop', started_at: '2026-03-01T10:03:00.000Z', payload: { kind: 'fix' } });
    log.appendEvent({
      run_id: 'run-loop',
      type: 'loop',
      started_at: '2026-03-01T10:04:00.000Z',
      payload: { kind: 'verify_fail' },
    });
    openRaw(sb.dbPath)
      .prepare(
        `INSERT INTO events (id, run_id, type, started_at, payload_json)
         VALUES (5, 'run-loop', 'loop', '2026-03-01T10:05:00.000Z', '{"kind":"nope"}')`,
      )
      .run();
    log.close();

    const port = await start(createFakeProcessTable());
    const detail = await httpGet(port, '/api/runs/run-loop');
    const events = await httpGet(port, '/api/runs/run-loop/events');
    const run = (detail.body as { run: { lanes: unknown; gaps: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(run.lanes).toEqual([
      { source: 'event', id: 1, lane: 'planner' },
      { source: 'event', id: 2, lane: 'reviewer' },
      { source: 'event', id: 3, lane: 'builder' },
      { source: 'event', id: 4, lane: 'verifiers' },
      { source: 'event', id: 5, lane: null },
    ]);
    expect(run.gaps).toEqual(['events.5.payload', 'runs/example-frontend/FE-216']);
    expect(events.body).toEqual({
      schema_version: 1,
      events: [
        { id: 1, type: 'loop', step: null, role: null, started_at: '2026-03-01T10:01:00.000Z', ended_at: null, payload: { kind: 'revision' }, status: null, input_tokens: null, output_tokens: null, cost: '\u2013' },
        { id: 2, type: 'loop', step: null, role: null, started_at: '2026-03-01T10:02:00.000Z', ended_at: null, payload: { kind: 'review' }, status: null, input_tokens: null, output_tokens: null, cost: '\u2013' },
        { id: 3, type: 'loop', step: null, role: null, started_at: '2026-03-01T10:03:00.000Z', ended_at: null, payload: { kind: 'fix' }, status: null, input_tokens: null, output_tokens: null, cost: '\u2013' },
        { id: 4, type: 'loop', step: null, role: null, started_at: '2026-03-01T10:04:00.000Z', ended_at: null, payload: { kind: 'verify_fail' }, status: null, input_tokens: null, output_tokens: null, cost: '\u2013' },
        { id: 5, type: 'loop', step: null, role: null, started_at: '2026-03-01T10:05:00.000Z', ended_at: null, payload: null, payload_raw: '{"kind":"nope"}', status: null, input_tokens: null, output_tokens: null, cost: '\u2013' },
      ],
    });
  });

  test('a draft_pr event maps to the router lane', async () => {
    const sb = home();
    const { log } = openLog(sb);
    passed(log, 'run-pr', 'FE-217');
    log.appendEvent({ run_id: 'run-pr', type: 'draft_pr', started_at: '2026-03-01T10:01:00.000Z', payload: { number: 212 } });
    log.close();

    const detail = await httpGet(await start(createFakeProcessTable()), '/api/runs/run-pr');
    const run = (detail.body as { run: { lanes: unknown } }).run;

    expect(detail.status).toBe(200);
    expect(run.lanes).toEqual([{ source: 'event', id: 1, lane: 'router' }]);
  });
});
