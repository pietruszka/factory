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
import {
  ARTIFACT_AGE_MS,
  ATTEMPT,
  inspectorAgedOut,
  openStepArtifacts,
  parseAttempt,
  PNG_SIGNATURE,
  screenshotDir,
  SHOT_FILE,
} from '../../src/run-folder/step-artifacts.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const START = '2026-03-01T12:00:00.000Z';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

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
  const server = openInspectServers[openInspectServers.length - 1];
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

function addRun(log: EventLog, endedAt?: string): void {
  const input = runInput({
    run_id: 'run_0001',
    repo: 'example-frontend',
    ticket: 'FE-123',
    flow: 'A',
    status: 'passed',
    started_at: START,
  });
  if (endedAt !== undefined) input.ended_at = endedAt;
  log.insertRun(input);
}

describe('shared step artifact rules', () => {
  test('exactly 30 days expires a missing prompt, conversation and screenshots', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    const ended = new Date(Date.parse(START) - ARTIFACT_AGE_MS).toISOString();
    addRun(log, ended);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: ended });
    createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const port = await start(deps);

    const step = await httpGet(port, '/api/runs/run_0001/steps/build/1');
    const conversation = await httpGet(port, '/api/runs/run_0001/steps/build/1/conversation');
    const screenshots = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');

    expect(step.body).toMatchObject({ schema_version: 1, step: { prompt: null, gaps: expect.arrayContaining(['expired']) } });
    expect(conversation.body).toMatchObject({ schema_version: 1, conversation: { empty_reason: 'expired' } });
    expect(screenshots.body).toMatchObject({ schema_version: 1, screenshots: { state: 'expired' } });
    expect(inspectorAgedOut(ended, Date.parse(START))).toBe(true);
    expect(inspectorAgedOut(new Date(Date.parse(START) - ARTIFACT_AGE_MS + 1).toISOString(), Date.parse(START))).toBe(false);
  });

  test('a retention_cleaned prompt path expires conversation on a young run, and a listed screenshot path expires only when no shot remains', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log, START);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    log.appendEvent({
      run_id: 'run_0001',
      type: 'retention_cleaned',
      started_at: START,
      payload: { run_folder: folder, paths: ['prompts/build.md', 'evidence/screenshots/build/01.png'] },
    });
    const port = await start(deps);

    const step = await httpGet(port, '/api/runs/run_0001/steps/build/1');
    const conversation = await httpGet(port, '/api/runs/run_0001/steps/build/1/conversation');
    const screenshots = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');
    expect(step.body).toMatchObject({ step: { gaps: expect.arrayContaining(['expired']) } });
    expect(conversation.body).toMatchObject({ conversation: { empty_reason: 'expired', prompt_path: 'runs/run_0001/prompts/build.md' } });
    expect(screenshots.body).toMatchObject({ screenshots: { state: 'expired', removed_files: 1 } });

    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '01.png'), PNG);
    const kept = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');
    expect(kept.body).toMatchObject({ screenshots: { state: 'ok' } });
  });

  test('attempt 0, -1 and ../1 are rejected on the step, conversation and screenshots routes', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const port = await start(deps);

    for (const attempt of ['0', '-1', '../1']) {
      const encoded = encodeURIComponent(attempt);
      const step = await httpGet(port, `/api/runs/run_0001/steps/build/${encoded}`);
      const conversation = await httpGet(port, `/api/runs/run_0001/steps/build/${encoded}/conversation`);
      const screenshots = await httpGet(port, `/api/runs/run_0001/steps/build/${encoded}/screenshots`);
      expect(step.body, attempt).toEqual({ schema_version: 1, step: null });
      expect(conversation.body, attempt).toEqual({ schema_version: 1, conversation: null });
      expect(screenshots.body, attempt).toEqual({ schema_version: 1, screenshots: null });
      expect(parseAttempt(attempt)).toBeUndefined();
      expect(ATTEMPT.test(attempt)).toBe(false);
    }
    expect(parseAttempt('1')).toBe(1);
  });

  test('SHOT_FILE, PNG_SIGNATURE and openStepArtifacts keep the existing names and lookup order', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const artifacts = openStepArtifacts(
      { env: sb.env, repo: 'example-frontend', ticket: 'FE-123', runId: 'run_0001' },
      'build',
      2,
    );
    expect(artifacts.stem).toBe('build-2');
    expect(artifacts.prompt).toBe('runs/run_0001/prompts/build-2.md');
    expect(artifacts.conversation).toBe('runs/run_0001/conversations/build-2.ndjson');
    expect(SHOT_FILE.test('01.png')).toBe(true);
    expect(SHOT_FILE.test('1.png')).toBe(false);
    expect(PNG.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)).toBe(true);

    const perRun = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    const legacy = join(folder, 'evidence', 'screenshots', 'build');
    mkdirSync(perRun, { recursive: true });
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(perRun, '01.png'), PNG);
    writeFileSync(join(legacy, '01.png'), Buffer.from('not-a-png'));
    const location = screenshotDir(sb.env, { repo: 'example-frontend', ticket: 'FE-123', runId: 'run_0001', stem: 'build' });
    expect(location?.relative).toBe('runs/run_0001/evidence/screenshots/build');

    const port = await start(deps);
    const listed = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');
    expect(listed.body).toMatchObject({
      screenshots: { dir: 'runs/run_0001/evidence/screenshots/build', shots: [expect.objectContaining({ file: '01.png' })] },
    });

    writeFileSync(join(perRun, '02.png'), Buffer.from('xxxx'));
    const mixed = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');
    expect(mixed.body).toMatchObject({
      screenshots: { shots: [expect.objectContaining({ file: '01.png' })] },
    });
  });
});
