import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { afterEach, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog, type EventLog } from '../../src/event-log/open.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import {
  hashDatabase,
  hashRunFolder,
  LIVE_PROMPT,
  LIVE_RUN,
  LIVE_TICKET,
  seedLiveExit,
} from '../support/live-exit.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const STARTED = '2026-12-01T00:00:00.000Z';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.CHROME_BIN,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/opt/google/chrome/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

afterEach(async () => {
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function chromeExecutable(): string {
  const found = CHROME_CANDIDATES.find((candidate) => candidate !== undefined && existsSync(candidate));
  if (found === undefined) throw new Error('inspect browser test needs Chrome. Set CHROME_PATH to the executable.');
  return found;
}

function seed(): void {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  const log: EventLog = track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: Date.parse(STARTED) }) }));
  log.insertRun(runInput({
    run_id: 'run-148',
    ticket: 'FE-148',
    repo: 'example-frontend',
    flow: 'A',
    status: 'building',
    started_at: STARTED,
  }));
  log.appendProcess({
    run_id: 'run-148',
    step: 'build',
    pid: 4242,
    command: 'agent --mode ask',
    started_at: STARTED,
  });
  log.close();
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

test('chrome shows the live process on an open run', async () => {
  seed();
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ deps: createFakeDeps({ start: Date.parse(STARTED) }) }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  const port = listenInfo(server).port;
  const browser = await chromium.launch({ executablePath: chromeExecutable() });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/runs/run-148`);
    await page.getByText('4242', { exact: true }).waitFor();
    const text = await page.locator('body').innerText();
    expect(text).toContain('4242');
    expect(text).toContain('agent --mode ask');
    expect(text).toContain(STARTED);
  } finally {
    await browser.close();
  }
}, 30_000);

test('chrome browse of the list, the run and the step leaves the database and the per-run folder unchanged', async () => {
  const home = seedLiveExit();
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ deps: home.deps }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  const port = listenInfo(server).port;
  const dbBefore = hashDatabase(home.sb.dbPath);
  const folderBefore = hashRunFolder(home.runFolder);
  const browser = await chromium.launch({ executablePath: chromeExecutable() });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/runs`);
    await page.waitForSelector(`[data-testid="run-list.card.${LIVE_TICKET}"]`);
    await page.goto(`http://127.0.0.1:${port}/runs/${LIVE_RUN}`);
    await page.waitForSelector('[data-testid="run-detail.header.status"]');
    await page.goto(`http://127.0.0.1:${port}/runs/${LIVE_RUN}/steps/build/1`);
    await page.waitForSelector('[data-testid="step-detail.prompt.body"]');
    expect(await page.locator('[data-testid="step-detail.prompt.body"]').innerText()).toBe(LIVE_PROMPT);
  } finally {
    await browser.close();
  }
  expect(hashDatabase(home.sb.dbPath)).toBe(dbBefore);
  expect(hashRunFolder(home.runFolder)).toBe(folderBefore);
}, 30_000);
