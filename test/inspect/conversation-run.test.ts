import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog, type EventLog } from '../../src/event-log/open.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const START = '2026-03-01T12:00:00.000Z';

afterEach(async () => {
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function openLog(sb: EventLogSandbox): { deps: FakeDeps; log: EventLog } {
  const deps = createFakeDeps({ start: Date.parse(START) });
  return { deps, log: track(openEventLog({ env: sb.env, deps })) };
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

async function start(deps: FakeDeps): Promise<number> {
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ processTable: createFakeProcessTable(), deps }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  return listenInfo(server).port;
}

function httpGet(port: number, path: string): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path }, (res) => {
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

function openSse(port: number, path: string): Promise<{ text: () => string; destroy: () => void }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      resolve({
        text: () => Buffer.concat(chunks).toString('utf8'),
        destroy: () => req.destroy(),
      });
    });
    req.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNRESET') return;
      reject(error);
    });
    req.end();
  });
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function addRun(log: EventLog, runId: string): void {
  log.insertRun(runInput({
    run_id: runId,
    repo: 'example-frontend',
    ticket: 'FE-123',
    flow: 'A',
    status: 'passed',
    started_at: START,
    ended_at: START,
  }));
}

function plant(folder: string, runId: string, line: string): void {
  const dir = join(folder, 'runs', runId, 'conversations');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'build.ndjson'), `${JSON.stringify({ kind: 'stdout', line, at: START })}\n`);
}

describe('conversation inspect per run', () => {
  test('GET and SSE for run_0001 return only that run conversation records', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log, 'run_0001');
    addRun(log, 'run_0002');
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    log.upsertStep({ run_id: 'run_0002', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    plant(folder, 'run_0001', 'only-first');
    plant(folder, 'run_0002', 'only-second');
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run_0001/steps/build/1/conversation');
    expect(response.body).toMatchObject({
      conversation: { records: [{ kind: 'stdout', line: 'only-first', at: START }] },
    });
    expect(JSON.stringify(response.body)).not.toContain('only-second');

    const stream = await openSse(port, '/api/runs/run_0001/steps/build/1/conversation/stream');
    await settle();
    expect(stream.text()).toContain('only-first');
    expect(stream.text()).not.toContain('only-second');
    stream.destroy();
  });

  test('a leftover flat conversation file is ignored', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log, 'run_0001');
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    mkdirSync(join(folder, 'conversations'), { recursive: true });
    writeFileSync(
      join(folder, 'conversations', 'build.ndjson'),
      `${JSON.stringify({ kind: 'stdout', line: 'flat-leftover', at: START })}\n`,
    );
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run_0001/steps/build/1/conversation');
    expect(response.body).toMatchObject({
      conversation: { empty_reason: 'missing', records: [] },
    });
    expect(JSON.stringify(response.body)).not.toContain('flat-leftover');
  });
});
