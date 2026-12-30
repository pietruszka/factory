import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { readRun } from '../../src/inspect/read.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { eventLogSandbox, runInput, track } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const NOW = '2026-12-01T00:02:00.000Z';

afterEach(() => {
  cleanupStatusTest();
});

/** A run row for `ticket`, and the run folder where that ticket's folder is named `dirName`. */
function seed(ticket = 'FE-123', flow = 'A', dirName = ticket) {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  const log = track(openEventLog({ env: sb.env, deps: createFakeDeps() }));
  log.insertRun(runInput({ run_id: 'run_0001', repo: 'example-frontend', ticket, flow, status: 'passed' }));
  log.close();
  const path = join(sb.home, 'runs', 'example-frontend', dirName, 'runs', 'run_0001');
  const write = (...names: string[]): void => {
    for (const name of names) {
      mkdirSync(dirname(join(path, name)), { recursive: true });
      writeFileSync(join(path, name), 'x');
    }
  };
  const runFolder = async () => (await readRun({
    reader: openEventLogReadOnly({ env: sb.env }), env: sb.env, runId: 'run_0001',
    processTable: createFakeProcessTable(), nowIso: NOW, nowMs: Date.parse(NOW),
  })).run?.run_folder;
  return { sb, path, write, runFolder };
}

test('the run names its own folder and the displayed artifacts in it', async () => {
  const { path, write, runFolder } = seed();
  write(
    'plan.md', 'decisions.md', 'refined-acs.md', 'frozen-tests.json', 'mockup.figcraft', 'evidence/diff.patch',
    'prompts/build.md', 'conversations/build.ndjson', 'evidence/gates/lint-0.log', 'evidence/screenshots/build/01.png', 'mockup/v1.png',
    'explore/steps.json', 'explore/attempt-2/video.webm', 'ticket.json', 'context/pack.json',
  );
  expect(await runFolder()).toEqual({
    path,
    files: [
      'conversations/build.ndjson', 'decisions.md', 'evidence/diff.patch', 'evidence/gates/lint-0.log', 'evidence/screenshots/build/01.png',
      'explore/attempt-2/video.webm', 'explore/steps.json', 'frozen-tests.json', 'mockup.figcraft', 'mockup/v1.png', 'plan.md', 'prompts/build.md', 'refined-acs.md',
    ],
  });
});

test('a flow F run whose ticket is a pull request URL uses the pr folder', async () => {
  const { path, write, runFolder } = seed('https://github.com/example-org/example-frontend/pull/42', 'F', 'pr-42');
  write('review.md');
  expect(await runFolder()).toEqual({ path, files: ['review.md'] });
});

test('a symlink that leaves the run folder, a broken one and a folder are not files', async () => {
  const { sb, path, write, runFolder } = seed();
  const outside = join(sb.tmp, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.md'), 'x');
  write('prompts/build.md');
  symlinkSync(join(outside, 'secret.md'), join(path, 'plan.md'));
  symlinkSync(join(outside, 'secret.md'), join(path, 'prompts', 'escape.md'));
  symlinkSync(join(path, 'prompts', 'build.md'), join(path, 'prompts', 'inside.md'));
  symlinkSync(outside, join(path, 'conversations'));
  symlinkSync(join(path, 'gone.md'), join(path, 'review.md'));
  symlinkSync(join(path, 'decisions.md'), join(path, 'decisions.md'));
  mkdirSync(join(path, 'refined-acs.md'));
  expect((await runFolder())?.files).toEqual(['prompts/build.md', 'prompts/inside.md']);
});

test('a run folder that is itself a symlink out of the ticket folder is null', async () => {
  const { sb, path, write, runFolder } = seed();
  write('plan.md');
  const outside = join(sb.tmp, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'plan.md'), 'x');
  rmSync(path, { recursive: true });
  symlinkSync(outside, path);
  expect(await runFolder()).toBeNull();
});

test('a missing run folder is null and reading the run does not create it', async () => {
  const { sb, runFolder } = seed();
  expect(await runFolder()).toBeNull();
  expect(existsSync(join(sb.home, 'runs'))).toBe(false);
});

test('a ticket that cannot name a folder is null', async () => {
  const { runFolder } = seed('not a ticket');
  expect(await runFolder()).toBeNull();
});
