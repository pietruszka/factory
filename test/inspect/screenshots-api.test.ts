import { existsSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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
const DAY = 24 * 60 * 60 * 1000;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

interface Shot {
  file: string;
  sequence: number;
  at: string;
  bytes: number;
  width: number;
  height: number;
  url: string;
}

interface Page {
  schema_version: number;
  screenshots: null | {
    stem: string;
    state: string;
    dir: string;
    removed_at: string | null;
    removed_files: number;
    shots: Shot[];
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

function httpCall(port: number, method: string, path: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function httpGet(port: number, path: string): Promise<{ status: number; body: Page }> {
  const response = await httpCall(port, 'GET', path);
  return { status: response.status, body: JSON.parse(response.body.toString('utf8')) as Page };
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

function line(n: string, at: string, bytes = PNG.length): string {
  return `${JSON.stringify({ n, file: `${n}.png`, bytes, at })}\n`;
}

describe('screenshot inspector routes', () => {
  test('index order plus an orphan png is oldest first, with stat bytes and an empty orphan at', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    const orphan = Buffer.concat([PNG, Buffer.from([9])]);
    writeFileSync(join(dir, '02.png'), PNG);
    writeFileSync(join(dir, '01.png'), PNG);
    writeFileSync(join(dir, '03.png'), orphan);
    writeFileSync(join(dir, 'index.ndjson'), [
      line('02', '2026-03-01T11:18:53.000Z', 1),
      line('01', '2026-03-01T11:18:52.000Z', 1),
    ].join(''));
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');

    expect(response.body.screenshots?.state).toBe('ok');
    expect(response.body.screenshots?.shots.map((shot) => shot.file)).toEqual(['01.png', '02.png', '03.png']);
    expect(response.body.screenshots?.shots[0]).toMatchObject({
      at: '2026-03-01T11:18:52.000Z',
      bytes: statSync(join(dir, '01.png')).size,
      width: 1,
      height: 1,
      url: '/api/runs/run_0001/steps/build/1/screenshots/01.png',
    });
    expect(response.body.screenshots?.shots[2]).toMatchObject({ at: '', bytes: orphan.length, width: 1, height: 1 });
  });

  test('a bad index line is skipped, a duplicate file is ignored, and a missing directory is not created', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const port = await start(deps);
    const absent = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');
    expect(absent.body.screenshots).toMatchObject({ state: 'empty', shots: [] });
    expect(existsSync(join(folder, 'runs', 'run_0001', 'evidence', 'screenshots'))).toBe(false);

    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '01.png'), PNG);
    writeFileSync(join(dir, 'index.ndjson'), [
      'not json\n',
      line('01', '2026-03-01T11:18:52.000Z'),
      line('01', '2026-03-01T11:19:00.000Z'),
    ].join(''));
    const response = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');
    expect(response.body.screenshots?.shots).toEqual([
      expect.objectContaining({ file: '01.png', at: '2026-03-01T11:18:52.000Z' }),
    ]);
  });

  test('GET returns the png with nosniff and no-store, and HEAD returns an empty body', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '01.png'), PNG);
    writeFileSync(join(dir, 'index.ndjson'), line('01', START));
    const port = await start(deps);

    const got = await httpCall(port, 'GET', '/api/runs/run_0001/steps/build/1/screenshots/01.png');
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(got.headers['cache-control']).toBe('no-store');
    expect(got.body.subarray(0, 8)).toEqual(PNG.subarray(0, 8));

    const head = await httpCall(port, 'HEAD', '/api/runs/run_0001/steps/build/1/screenshots/01.png');
    expect(head.status).toBe(200);
    expect(head.body.length).toBe(0);
  });

  test('a bad screenshot name is 400, and a symlink that leaves the directory is 404 and not listed', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const outside = join(sb.tmp, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, '01.png'), PNG);
    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '02.png'), PNG);
    symlinkSync(join(outside, '01.png'), join(dir, '01.png'));
    const port = await start(deps);
    const list = '/api/runs/run_0001/steps/build/1/screenshots';

    for (const name of ['1.png', '01.PNG', '../01.png', 'index.ndjson', '%2e%2e%2f01.png']) {
      const response = await httpCall(port, 'GET', `${list}/${name}`);
      expect(response.status, name).toBe(400);
      expect(response.body.toString('utf8')).toBe('Bad request');
    }
    const listed = await httpGet(port, list);
    expect(listed.body.screenshots?.shots.map((shot) => shot.file)).toEqual(['02.png']);
    const missing = await httpCall(port, 'GET', `${list}/03.png`);
    expect(missing.status).toBe(404);
    const escaped = await httpCall(port, 'GET', `${list}/01.png`);
    expect(escaped.status).toBe(404);

    rmSync(dir, { recursive: true });
    symlinkSync(outside, dir);
    const linked = await httpGet(port, list);
    expect(linked.body.screenshots?.shots).toEqual([]);
    const linkedFile = await httpCall(port, 'GET', `${list}/01.png`);
    expect(linkedFile.status).toBe(404);
  });

  test('no directory is empty, the image is 404, and the directory is still absent', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const port = await start(deps);

    const response = await httpGet(port, '/api/runs/run_0001/steps/build/1/screenshots');
    const image = await httpCall(port, 'GET', '/api/runs/run_0001/steps/build/1/screenshots/01.png');

    expect(response.body.screenshots).toMatchObject({ state: 'empty', shots: [] });
    expect(image.status).toBe(404);
    expect(existsSync(join(folder, 'runs', 'run_0001', 'evidence', 'screenshots'))).toBe(false);
  });

  test('thirty days with no file is expired, a file still on disk is served, and build-2 does not expire build', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    const ended = new Date(Date.parse(START) - 30 * DAY).toISOString();
    addRun(log, ended);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: ended });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const port = await start(deps);
    const list = '/api/runs/run_0001/steps/build/1/screenshots';

    const aged = await httpGet(port, list);
    expect(aged.body.screenshots?.state).toBe('expired');

    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '01.png'), PNG);
    const kept = await httpGet(port, list);
    const image = await httpCall(port, 'GET', `${list}/01.png`);
    expect(kept.body.screenshots?.state).toBe('ok');
    expect(image.status).toBe(200);

    rmSync(dir, { recursive: true });
    log.updateRunStatus('run_0001', 'passed', new Date(Date.parse(START) - DAY).toISOString());
    log.appendEvent({
      run_id: 'run_0001',
      type: 'retention_cleaned',
      started_at: START,
      payload: { run_folder: folder, paths: ['evidence/screenshots/build-2/01.png'] },
    });
    const other = await httpGet(port, list);
    expect(other.body.screenshots?.state).toBe('empty');

    log.appendEvent({
      run_id: 'run_0001',
      type: 'retention_cleaned',
      started_at: START,
      payload: { run_folder: folder, paths: ['evidence/screenshots/build/01.png', 'evidence/screenshots/build/index.ndjson'] },
    });
    const cleaned = await httpGet(port, list);
    expect(cleaned.body.screenshots).toMatchObject({ state: 'expired', removed_files: 1 });
  });

  test('a leftover flat screenshot directory is ignored', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const perRunBytes = Buffer.concat([PNG, Buffer.from([1])]);
    const legacyBytes = Buffer.concat([PNG, Buffer.from([2])]);
    const perRun = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    const legacy = join(folder, 'evidence', 'screenshots', 'build');
    mkdirSync(perRun, { recursive: true });
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(perRun, '01.png'), perRunBytes);
    writeFileSync(join(legacy, '02.png'), legacyBytes);
    const port = await start(deps);
    const list = '/api/runs/run_0001/steps/build/1/screenshots';

    const preferred = await httpGet(port, list);
    const preferredImage = await httpCall(port, 'GET', `${list}/01.png`);
    const ignored = await httpCall(port, 'GET', `${list}/02.png`);
    expect(preferred.body.screenshots?.dir).toBe('runs/run_0001/evidence/screenshots/build');
    expect(preferred.body.screenshots?.shots.map((shot) => shot.file)).toEqual(['01.png']);
    expect(preferredImage.body).toEqual(perRunBytes);
    expect(ignored.status).toBe(404);

    rmSync(join(folder, 'runs'), { recursive: true });
    const leftover = await httpGet(port, list);
    const leftoverImage = await httpCall(port, 'GET', `${list}/02.png`);
    expect(leftover.body.screenshots?.dir).toBe('runs/run_0001/evidence/screenshots/build');
    expect(leftover.body.screenshots?.shots).toEqual([]);
    expect(leftoverImage.status).toBe(404);
  });

  test('a running step with pngs is running, and a running step with no directory is running and empty', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'running', started_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '01.png'), PNG);
    writeFileSync(join(dir, '02.png'), PNG);
    const port = await start(deps);
    const list = '/api/runs/run_0001/steps/build/1/screenshots';

    const withShots = await httpGet(port, list);
    expect(withShots.body.screenshots).toMatchObject({ state: 'running' });
    expect(withShots.body.screenshots?.shots).toHaveLength(2);

    rmSync(dir, { recursive: true });
    const none = await httpGet(port, list);
    expect(none.body.screenshots).toMatchObject({ state: 'running', shots: [] });
  });

  test('an unknown run and attempt 0 are null, and a missing database is null', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    const port = await start(deps);

    const unknown = await httpGet(port, '/api/runs/run-missing/steps/build/1/screenshots');
    const unknownImage = await httpCall(port, 'GET', '/api/runs/run-missing/steps/build/1/screenshots/01.png');
    const attempt = await httpGet(port, '/api/runs/run_0001/steps/build/0/screenshots');
    const attemptImage = await httpCall(port, 'GET', '/api/runs/run_0001/steps/build/0/screenshots/01.png');
    expect(unknown.body).toEqual({ schema_version: 1, screenshots: null });
    expect(unknownImage.status).toBe(404);
    expect(attempt.body).toEqual({ schema_version: 1, screenshots: null });
    expect(attemptImage.status).toBe(404);

    const emptyHome = home();
    const emptyDeps = createFakeDeps({ start: Date.parse(START) });
    const emptyPort = await start(emptyDeps);
    expect(existsSync(emptyHome.dbPath)).toBe(false);
    const missing = await httpGet(emptyPort, '/api/runs/run_0001/steps/build/1/screenshots');
    const missingImage = await httpCall(emptyPort, 'GET', '/api/runs/run_0001/steps/build/1/screenshots/01.png');
    expect(missing.body).toEqual({ schema_version: 1, screenshots: null });
    expect(missingImage.status).toBe(404);
  });

  test('a png under a dot-prefixed factory home is served, and a dotfile name stays 400', async () => {
    const base = eventLogSandbox();
    const dotHome = join(base.tmp, '.factory');
    const sb: EventLogSandbox = {
      tmp: base.tmp,
      home: dotHome,
      dbPath: join(dotHome, 'factory.db'),
      env: { HOME: base.tmp, FACTORY_HOME: dotHome },
    };
    pointEnvAt(sb);
    const { deps, log } = openLog(sb);
    addRun(log);
    log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, status: 'done', started_at: START, ended_at: START });
    const folder = createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    const dir = join(folder, 'runs', 'run_0001', 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '01.png'), PNG);
    writeFileSync(join(dir, 'index.ndjson'), line('01', START));
    const port = await start(deps);

    const got = await httpCall(port, 'GET', '/api/runs/run_0001/steps/build/1/screenshots/01.png');
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.body).toEqual(PNG);

    const hidden = await httpCall(port, 'GET', '/api/runs/run_0001/steps/build/1/screenshots/.01.png');
    expect(hidden.status).toBe(400);
    expect(hidden.body.toString('utf8')).toBe('Bad request');
  });
});
