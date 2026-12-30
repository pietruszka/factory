import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog, openEventLogReadOnly, type EventLog } from '../../src/event-log/open.js';
import { pollConversation } from '../../src/inspect/conversation.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';
import { waitFor } from '../support/worker-runtime.js';

const START = '2026-03-01T12:00:00.000Z';
const SECRET = 'supersecretvalue';

afterEach(async () => {
  delete process.env.API_TOKEN;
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

function openSse(port: number, path: string): Promise<{ text: () => string; ended: () => boolean; destroy: () => void }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path }, (res) => {
      const chunks: Buffer[] = [];
      let ended = false;
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        ended = true;
      });
      resolve({
        text: () => Buffer.concat(chunks).toString('utf8'),
        ended: () => ended,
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

function addRun(log: EventLog, endedAt?: string): void {
  const input = runInput({
    run_id: 'run-1',
    repo: 'example-frontend',
    ticket: 'FE-123',
    flow: 'A',
    status: 'passed',
    started_at: START,
  });
  if (endedAt !== undefined) input.ended_at = endedAt;
  log.insertRun(input);
}

describe('conversation inspector routes', () => {
  test('a written file is served with its lines and secrets 0', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    mkdirSync(join(folder, 'runs', 'run-1', 'conversations'), { recursive: true });
    writeFileSync(join(folder, 'runs', 'run-1', 'conversations', 'build.ndjson'), [
      '{"kind":"stdout","line":"alpha","at":"2026-01-01T00:00:00.000Z"}',
      '{"kind":"stdout","line":"beta","at":"2026-01-01T00:00:00.000Z"}',
      '',
    ].join('\n'));
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run-1/steps/build/1/conversation');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      schema_version: 1,
      conversation: {
        secrets: 0,
        records: [
          { kind: 'stdout', line: 'alpha', at: '2026-01-01T00:00:00.000Z' },
          { kind: 'stdout', line: 'beta', at: '2026-01-01T00:00:00.000Z' },
        ],
      },
    });
  });

  test('a stored secret is redacted on the way out and the file is left as it was', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'done', started_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const path = join(folder, 'runs', 'run-1', 'conversations', 'build.ndjson');
    mkdirSync(join(folder, 'runs', 'run-1', 'conversations'), { recursive: true });
    const stored = `{"kind":"stdout","line":"see ${SECRET}","at":"2026-01-01T00:00:00.000Z"}\n`;
    writeFileSync(path, stored);
    process.env.API_TOKEN = SECRET;
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run-1/steps/build/1/conversation');

    expect(JSON.stringify(response.body)).not.toContain(SECRET);
    expect(JSON.stringify(response.body)).toContain('[REDACTED]');
    expect(readFileSync(path, 'utf8')).toBe(stored);
  });

  test('a missing log on a young run is missing and names the 12 byte prompt', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'done', started_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    mkdirSync(join(folder, 'runs', 'run-1', 'prompts'), { recursive: true });
    writeFileSync(join(folder, 'runs', 'run-1', 'prompts', 'build.md'), '123456789012');
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run-1/steps/build/1/conversation');

    expect(response.body).toMatchObject({
      schema_version: 1,
      conversation: { empty_reason: 'missing', prompt_bytes: 12, prompt_path: 'runs/run-1/prompts/build.md' },
    });
  });

  test('a missing log 31 days after ended_at is missing', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log, new Date(Date.parse(START) - 31 * 24 * 60 * 60 * 1000).toISOString());
    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'done', started_at: START });
    createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run-1/steps/build/1/conversation');

    expect(response.body).toMatchObject({ schema_version: 1, conversation: { empty_reason: 'missing' } });
  });

  test('an unknown run id is conversation null', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run-missing/steps/build/1/conversation');

    expect(response.body).toEqual({ schema_version: 1, conversation: null });
  });

  test('the stream emits a record on the next tick and done when the step has ended', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'running', started_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const path = join(folder, 'runs', 'run-1', 'conversations', 'build.ndjson');
    mkdirSync(join(folder, 'runs', 'run-1', 'conversations'), { recursive: true });
    writeFileSync(path, '');
    const port = await start(deps);
    const stream = await openSse(port, '/api/runs/run-1/steps/build/1/conversation/stream');

    appendFileSync(path, '{"kind":"stdout","line":"hello-line","at":"2026-03-01T12:00:00.000Z"}\n');
    deps.advance(200);
    // The frames cross a real socket, so a fixed wait can be too short on a slow machine.
    await waitFor(() => stream.text().includes('hello-line'));

    expect(stream.text()).toContain('event: record');

    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'done', ended_at: '2026-03-01T12:00:01.000Z' });
    deps.advance(200);
    await waitFor(() => stream.ended());

    expect(stream.text()).toContain('event: done');
    expect(stream.text()).toContain('{"reason":"complete"}');
  });

  test('a poll does not read an unchanged log again, and new lines still arrive', () => {
    const sb = home();
    const { log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'running', started_at: START });
    const dir = join(createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' }), 'runs', 'run-1', 'conversations');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'build.ndjson');
    writeFileSync(path, 'first\n');
    const reader = openEventLogReadOnly({ env: sb.env });
    const state = { sent: 0 };
    const poll = () => pollConversation(state, { reader, env: sb.env, runId: 'run-1', step: 'build', attempt: '1' });

    expect(poll().frames).toHaveLength(1);
    // A read of this file would fail, and the poll would then start over.
    chmodSync(path, 0o000);
    expect(poll()).toEqual({ frames: [], done: null });
    expect(state.sent).toBe(1);
    chmodSync(path, 0o600);
    appendFileSync(path, 'second\n');
    expect(poll().frames).toEqual([expect.stringContaining('second')]);
    reader.close();
  });

  test('destroying the request clears the timer', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run-1', step: 'build', attempt: 1, status: 'running', started_at: START });
    createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const port = await start(deps);
    const stream = await openSse(port, '/api/runs/run-1/steps/build/1/conversation/stream');

    stream.destroy();
    expect(() => deps.advance(200)).not.toThrow();
    await settle();
  });
});
