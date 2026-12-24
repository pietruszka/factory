import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';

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
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ processTable }) },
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

test('a rejected gate payload returns the stored text and a parsed payload omits it', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run_0001', ticket: 'FE-123', status: 'passed', startedAt: '2026-02-01T00:00:00.000Z' });
  log.appendEvent({
    run_id: 'run_0001',
    type: 'run_status',
    started_at: '2026-03-01T10:01:00.000Z',
    payload: { from: 'planning', to: 'awaiting_approval' },
  });
  log.appendEvent({
    run_id: 'run_0001',
    type: 'usage',
    started_at: '2026-03-01T10:02:00.000Z',
  });
  openRaw(sb.dbPath)
    .prepare(
      "INSERT INTO events (id, run_id, type, started_at, payload_json) VALUES (7, 'run_0001', 'gate', '2026-03-01T10:03:00.000Z', '{')",
    )
    .run();
  openRaw(sb.dbPath)
    .prepare(
      `INSERT INTO events (id, run_id, type, started_at, payload_json)
       VALUES (8, 'run_0001', 'loop', '2026-03-01T10:04:00.000Z', '{"kind":"nope"}')`,
    )
    .run();
  log.close();

  const events = await httpGet(await start(createFakeProcessTable()), '/api/runs/run_0001/events');
  const body = events.body as { events: Array<Record<string, unknown>> };

  expect(events.status).toBe(200);
  expect(body.events[0]).toMatchObject({ type: 'run_status', payload: { from: 'planning', to: 'awaiting_approval' } });
  expect(body.events[0]).not.toHaveProperty('payload_raw');
  expect(body.events[1]).toMatchObject({ type: 'usage', payload: null });
  expect(body.events[1]).not.toHaveProperty('payload_raw');
  expect(body.events[2]).toMatchObject({ id: 7, type: 'gate', payload: null, payload_raw: '{' });
  expect(body.events[3]).toMatchObject({ id: 8, type: 'loop', payload: null, payload_raw: '{"kind":"nope"}' });
});
