import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { afterEach, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog, type EventLog } from '../../src/event-log/open.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const NOW = '2026-03-10T00:00:00.000Z';
const NOW_MS = Date.parse(NOW);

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
  const log: EventLog = track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: NOW_MS }) }));
  log.insertRun(runInput({
    run_id: 'run-103',
    ticket: 'FE-103',
    repo: 'example-frontend',
    flow: 'E',
    status: 'passed',
    started_at: '2026-03-08T00:00:00.000Z',
    ended_at: '2026-03-08T01:00:00.000Z',
  }));
  log.appendEvent({
    run_id: 'run-103',
    type: 'usage',
    started_at: '2026-03-08T00:00:00.000Z',
    cost_usd: 1,
    usage_source: 'reported',
    input_tokens: 1000,
    output_tokens: 50,
  });
  log.insertRun(runInput({
    run_id: 'run-101',
    ticket: 'FE-101',
    repo: 'example-frontend',
    flow: 'A',
    status: 'building',
    started_at: '2026-03-07T00:00:00.000Z',
  }));
  log.appendEvent({
    run_id: 'run-101',
    type: 'usage',
    started_at: '2026-03-07T00:00:00.000Z',
    cost_usd: 0.25,
    usage_source: 'estimated',
  });
  log.upsertStep({ run_id: 'run-101', step: 'implement', attempt: 1, status: 'running' });
  const folder = join(runFolderPath(sb.env, 'example-frontend', 'FE-101'), 'runs', 'run-101');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'ticket.json'), JSON.stringify({
    ticket: {
      key: 'FE-101',
      summary: 'Add list view',
      description: 'Runs listed on one page.',
      acceptanceCriteria: 'The list shows one card per run.',
      status: 'To Do',
    },
    hash: { digest: '0'.repeat(64) },
  }));
  log.insertRun(runInput({
    run_id: 'run-102',
    ticket: 'FE-102',
    repo: 'example-frontend',
    flow: 'H',
    status: 'killed',
    started_at: '2026-03-02T00:00:00.000Z',
    ended_at: '2026-03-02T00:00:30.000Z',
  }));
  log.appendEvent({
    run_id: 'run-102',
    type: 'usage',
    started_at: '2026-03-02T00:00:00.000Z',
    cost_usd: 5,
    usage_source: 'reported',
  });
  log.close();
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

test('chrome opens the served list in fixture order', async () => {
  seed();
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ deps: createFakeDeps({ start: NOW_MS }) }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  const port = listenInfo(server).port;
  const browser = await chromium.launch({ executablePath: chromeExecutable() });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('[data-testid="run-list.card.FE-103"]');
    const text = (await page.locator('a[data-testid^="run-list.card."]').allInnerTexts()).join('\n');
    const first = text.indexOf('FE-103');
    const second = text.indexOf('FE-101');
    const third = text.indexOf('FE-102');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(second);
    expect(second).toBeLessThan(third);
    expect(page.url()).toContain('/runs');
    await page.locator('[data-testid="run-list.card.FE-103"]').click();
    await page.waitForURL(/\/runs\/run-103$/);
    await page.reload();
    const button = page.getByTestId('run-detail.header.details');
    const sheet = page.getByTestId('run-detail.header.details.sheet');
    await button.waitFor();
    expect(await sheet.isVisible()).toBe(false);
    for (const close of [() => page.keyboard.press('Escape'), () => page.getByTestId('run-detail.header.details.close').click()]) {
      await button.click();
      expect(await page.getByTestId('run-detail.details.run').innerText()).toBe('run-103');
      expect(await sheet.isVisible()).toBe(true);
      await close();
      expect(await sheet.isVisible()).toBe(false);
      expect(await button.evaluate((node) => node === document.activeElement)).toBe(true);
    }
  } finally {
    await browser.close();
  }
});
