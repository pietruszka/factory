import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog, type EventLog } from '../../src/event-log/open.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, openRaw, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const START = '2026-12-01T00:00:00.000Z';
const REPO = 'example-frontend';
const RUN = 'run_0001';
const TICKET = 'FE-123';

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

function addRun(log: EventLog, repo = REPO): void {
  log.insertRun(runInput({
    run_id: RUN,
    repo,
    ticket: TICKET,
    status: 'passed',
    started_at: START,
    ended_at: START,
  }));
}

function worktreePath(sb: EventLogSandbox): string {
  return join(sb.home, 'cache', 'worktrees', REPO, RUN);
}

function addCreated(log: EventLog, path: string, mode: 'linked' | 'standalone' = 'linked'): void {
  log.appendEvent({
    run_id: RUN,
    type: 'worktree_created',
    started_at: START,
    payload: { path, base_commit: 'abc1234', mode },
  });
}

function writeRepoYaml(sb: EventLogSandbox, body: string, name = REPO): void {
  mkdirSync(join(sb.home, 'repos'), { recursive: true });
  writeFileSync(join(sb.home, 'repos', `${name}.yaml`), body);
}

const UI_YAML = [
  'match:',
  `  path: /tmp/${REPO}`,
  'ui:',
  '  dev_server: npm run dev',
  '  url: http://localhost:5173',
  '  port: 5173',
  '  viewports:',
  '    - { name: desktop, width: 1280, height: 800 }',
  '',
].join('\n');

describe('inspect run worktree and app_run', () => {
  test('an unknown run stays run null with no worktree or app_run keys', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.close();

    const missing = await httpGet(await start(deps), '/api/runs/missing');

    expect(missing.body).toEqual({ schema_version: 1, run: null });
  });

  test('a run with no worktree_created has worktree null and app_run null', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.close();

    const body = (await httpGet(await start(deps), `/api/runs/${RUN}`)).body as {
      run: { worktree: unknown; app_run: unknown };
    };

    expect(body.run.worktree).toBeNull();
    expect(body.run.app_run).toBeNull();
  });

  test('base_commit is the commit the run started from after a resume moved the base (FAC-354)', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    addCreated(log, worktreePath(sb));
    log.updateRunBaseCommit(RUN, 'def5678');
    log.close();

    expect((await httpGet(await start(deps), `/api/runs/${RUN}`)).body).toMatchObject({ run: { base_commit: 'abc1234' } });
  });

  test('the latest worktree_created path stays after a later remove of the same folder', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    const path = worktreePath(sb);
    mkdirSync(path, { recursive: true });
    addCreated(log, path);
    log.appendEvent({
      run_id: RUN,
      type: 'worktree_removed',
      started_at: START,
      payload: { path, mode: 'linked' },
    });
    log.close();

    const body = (await httpGet(await start(deps), `/api/runs/${RUN}`)).body as {
      run: { worktree: { path: string; mode: string; removed: boolean; exists: boolean } };
    };

    expect(body.run.worktree).toEqual({ path, mode: 'linked', removed: true, exists: true });
  });

  test('a later create after a remove uses the latest create', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    const first = worktreePath(sb);
    const second = join(sb.home, 'cache', 'worktrees', REPO, 'run_0002');
    mkdirSync(second, { recursive: true });
    addCreated(log, first);
    log.appendEvent({
      run_id: RUN,
      type: 'worktree_removed',
      started_at: START,
      payload: { path: first, mode: 'linked' },
    });
    addCreated(log, second, 'standalone');
    log.close();

    const body = (await httpGet(await start(deps), `/api/runs/${RUN}`)).body as {
      run: { worktree: unknown };
    };

    expect(body.run.worktree).toEqual({ path: second, mode: 'standalone', removed: false, exists: true });
  });

  test('exists is false when the recorded folder is gone', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    const path = worktreePath(sb);
    addCreated(log, path);
    log.close();

    const body = (await httpGet(await start(deps), `/api/runs/${RUN}`)).body as {
      run: { worktree: { exists: boolean; removed: boolean; path: string } };
    };

    expect(body.run.worktree).toEqual({ path, mode: 'linked', removed: false, exists: false });
  });

  test('a rejected worktree_created payload is worktree null and the run page still answers', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.close();
    openRaw(sb.dbPath)
      .prepare(
        "INSERT INTO events (run_id, type, started_at, payload_json) VALUES (?, 'worktree_created', ?, '{')",
      )
      .run(RUN, START);

    const response = await httpGet(await start(deps), `/api/runs/${RUN}`);
    const body = response.body as { run: { ticket: string; worktree: unknown } };

    expect(response.status).toBe(200);
    expect(body.run.ticket).toBe(TICKET);
    expect(body.run.worktree).toBeNull();
  });

  test('a damaged worktree_removed payload leaves the path shown as not removed', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    const path = worktreePath(sb);
    addCreated(log, path);
    log.close();
    openRaw(sb.dbPath)
      .prepare(
        "INSERT INTO events (run_id, type, started_at, payload_json) VALUES (?, 'worktree_removed', ?, '{')",
      )
      .run(RUN, START);

    const body = (await httpGet(await start(deps), `/api/runs/${RUN}`)).body as {
      run: { worktree: unknown };
    };

    expect(body.run.worktree).toEqual({ path, mode: 'linked', removed: false, exists: false });
  });

  test('app_run reads ui.dev_server and ui.url from the repo yaml only', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    writeRepoYaml(sb, UI_YAML);
    writeFileSync(join(sb.home, 'config.yaml'), [
      'ui:',
      '  dev_server: pnpm dev',
      '  url: http://localhost:9999',
      '  port: 9999',
      '  viewports:',
      '    - { name: desktop, width: 1280, height: 800 }',
      '',
    ].join('\n'));
    log.close();

    const body = (await httpGet(await start(deps), `/api/runs/${RUN}`)).body as {
      run: { app_run: unknown };
    };

    expect(body.run.app_run).toEqual({ command: 'npm run dev', port: 5173, cwd: null, url: 'http://localhost:5173' });

    writeRepoYaml(sb, `${UI_YAML}gates_cwd: apps/web\n`);
    const inFolder = (await httpGet(listenInfo(openInspectServers[0]!).port, `/api/runs/${RUN}`)).body as { run: { app_run: unknown } };
    expect(inFolder.run.app_run).toMatchObject({ cwd: 'apps/web' });
  });

  test('a missing repo yaml, a file with no ui block, and invalid yaml leave app_run null', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log);
    log.close();
    const port = await start(deps);

    const missing = (await httpGet(port, `/api/runs/${RUN}`)).body as { run: { app_run: unknown } };
    expect(missing.run.app_run).toBeNull();

    writeRepoYaml(sb, ['match:', `  path: /tmp/${REPO}`, ''].join('\n'));
    const noUi = (await httpGet(port, `/api/runs/${RUN}`)).body as { run: { app_run: unknown } };
    expect(noUi.run.app_run).toBeNull();

    writeRepoYaml(sb, ':\n  - bad\n');
    const bad = await httpGet(port, `/api/runs/${RUN}`);
    expect(bad.status).toBe(200);
    expect((bad.body as { run: { app_run: unknown; ticket: string } }).run).toMatchObject({
      ticket: TICKET,
      app_run: null,
    });
  });

  test('a repo name that is not a slug leaves app_run null', async () => {
    const sb = home();
    const { deps, log } = openLog(sb);
    addRun(log, 'not a slug');
    writeRepoYaml(sb, UI_YAML, 'not a slug');
    log.close();

    const body = (await httpGet(await start(deps), `/api/runs/${RUN}`)).body as {
      run: { app_run: unknown };
    };

    expect(body.run.app_run).toBeNull();
  });
});
