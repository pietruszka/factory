// @vitest-environment jsdom
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open';
import { killRun } from '../../src/kill/kill-run';
import { createFakeProcessTable } from '../../src/ports/process-table';
import { createFakeSpawner } from '../../src/ports/spawner';
import { sessionOf } from '../../src/session/session';
import { runCapture } from '../support/cli-harness';
import { track } from '../support/event-log';
import {
  hashDatabase,
  hashRunFolder,
  LIVE_COMMAND,
  LIVE_PID,
  LIVE_PROMPT,
  LIVE_RUN,
  LIVE_STARTED,
  LIVE_TICKET,
  seedFiveHundred,
  seedLiveExit,
} from '../support/live-exit';
import { cleanupStatusTest } from '../support/status';
import { text } from '../support/text';
import { routes } from '../../ui/routes';

let advanced = 0;

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
  advanced = 0;
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

function httpGet(port: number, path: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown));
    });
    req.on('error', reject);
    req.end();
  });
}

async function startInspect(deps: ReturnType<typeof seedLiveExit>['deps']): Promise<{ port: number; address: string }> {
  const processTable = createFakeProcessTable();
  processTable.record({ pid: LIVE_PID, command: LIVE_COMMAND, startedAt: Date.parse(LIVE_STARTED), startTime: `start of ${LIVE_PID}` });
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ processTable, deps }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  const info = listenInfo(server);
  return { port: info.port, address: info.address };
}

function stubServer(port: number): void {
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://127.0.0.1');
    return httpGet(port, `${url.pathname}${url.search}`).then((body) => ({ ok: true, json: () => Promise.resolve(body) }));
  });
}

function openAt(path: string, port: number): void {
  stubServer(port);
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

function usePollClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  notifyManager.setScheduler((callback) => {
    act(() => {
      callback();
    });
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    if (ms > 0) {
      advanced += ms;
      vi.advanceTimersByTime(ms);
    }
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function waitForId(id: string): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (screen.queryByTestId(id) !== null) return;
    await advance(0);
  }
  throw new Error(`missing ${id}`);
}

test('500 generated runs come back from one list read and the fake clock has not moved', async () => {
  const home = seedFiveHundred();
  const started = home.deps.now();
  const { port, address } = await startInspect(home.deps);
  expect(address).toBe('127.0.0.1');
  const body = await httpGet(port, '/api/list') as { runs: Array<{ run_id: string | null }> };
  const ids = body.runs.map((run) => run.run_id);
  expect(ids).toHaveLength(500);
  expect(new Set(ids).size).toBe(500);
  expect(ids).toContain('run_0001');
  expect(ids).toContain('run_0500');
  expect(home.deps.now()).toBe(started);
});

test('a browse of the list, the run and the step leaves the database and the per-run folder unchanged', async () => {
  const home = seedLiveExit();
  const { port, address } = await startInspect(home.deps);
  expect(address).toBe('127.0.0.1');
  const dbBefore = hashDatabase(home.sb.dbPath);
  const folderBefore = hashRunFolder(home.runFolder);

  const list = await httpGet(port, '/api/list') as { runs: Array<{ run_id: string | null }> };
  expect(list.runs.map((run) => run.run_id)).toContain(LIVE_RUN);
  const detail = await httpGet(port, `/api/runs/${LIVE_RUN}`) as {
    run: { status: string; steps: unknown[]; processes: Array<{ pid: number | null }>; totals: { cost: string } };
  };
  expect(detail.run.status).toBe('building');
  expect(detail.run.steps).toHaveLength(2);
  expect(detail.run.processes[0]?.pid).toBe(LIVE_PID);
  expect(detail.run.totals.cost).toBe('$1.50 reported');
  const step = await httpGet(port, `/api/runs/${LIVE_RUN}/steps/build/1`) as { step: { prompt: string | null } };
  expect(step.step.prompt).toBe(LIVE_PROMPT);

  openAt('/runs', port);
  expect(await screen.findByTestId(`run-list.card.${LIVE_TICKET}`)).toBeTruthy();
  cleanup();
  openAt(`/runs/${LIVE_RUN}`, port);
  expect(await screen.findByTestId('run-detail.steps.plan-1.label')).toBeTruthy();
  expect(text('run-detail.steps.build-1.label')).toBe('build');
  expect(text('run-detail.header.cost')).toBe('$1.50');
  expect(text('run-detail.process.4242.pid')).toBe('4242');
  cleanup();
  openAt(`/runs/${LIVE_RUN}/steps/build/1`, port);
  expect(await screen.findByTestId('step-detail.prompt.body')).toBeTruthy();
  expect(text('step-detail.prompt.body')).toBe(LIVE_PROMPT);

  expect(hashDatabase(home.sb.dbPath)).toBe(dbBefore);
  expect(hashRunFolder(home.runFolder)).toBe(folderBefore);
});

test('a new event is on the open run after 1000 ms of fake time', async () => {
  const home = seedLiveExit();
  const { port } = await startInspect(home.deps);
  usePollClock();
  openAt(`/runs/${LIVE_RUN}`, port);
  await waitForId('run-detail.process.4242.pid');
  expect(text('run-detail.header.cost')).toBe('$1.50');
  expect(text('run-detail.steps.build-1.label')).toBe('build');
  cleanup();

  openAt(`/runs/${LIVE_RUN}/events`, port);
  await waitForId('run-detail.log.row.1');

  const log = track(openEventLog({ env: home.sb.env, deps: home.deps }));
  const inserted = log.appendEvent({
    run_id: LIVE_RUN,
    type: 'usage',
    step: 'build',
    attempt: 1,
    started_at: LIVE_STARTED,
    cost_usd: 0.25,
    usage_source: 'reported',
  });
  expect(advanced).toBe(0);
  await advance(1000);
  await waitForId(`run-detail.log.row.${String(inserted.id)}`);
  expect(advanced).toBe(1000);
  expect(advanced).not.toBe(3000);
});

test('killRun leaves the page killed, with the pid gone and no kill control', async () => {
  const home = seedLiveExit();
  const { port } = await startInspect(home.deps);
  usePollClock();
  openAt(`/runs/${LIVE_RUN}`, port);
  await waitForId('run-detail.process.4242.pid');
  expect(screen.queryByRole('button', { name: /kill/i })).toBeNull();
  expect(screen.queryByRole('link', { name: /kill/i })).toBeNull();

  const log = track(openEventLog({ env: home.sb.env, deps: home.deps }));
  const reader = track(openEventLogReadOnly({ env: home.sb.env }));
  const run = sessionOf({ env: home.sb.env, deps: home.deps, log, reader }).getRun(LIVE_RUN);
  await killRun({
    run,
    spawner: createFakeSpawner(),
    processTable: createFakeProcessTable(),
    graceMs: 0,
  });
  await advance(1000);
  // The poll is a real request: on a slow runner its answer is not in yet when the clock has moved.
  for (let i = 0; i < 40 && text('run-detail.header.status') !== 'killed'; i += 1) await advance(0);
  expect(text('run-detail.header.status')).toBe('killed');
  expect(screen.queryByTestId('run-detail.process.4242')).toBeNull();
  expect(screen.queryByRole('button', { name: /kill/i })).toBeNull();
  expect(screen.queryByRole('link', { name: /kill/i })).toBeNull();
});
