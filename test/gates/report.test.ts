import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { runGate } from '../../src/gates/gate.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';

afterEach(async () => {
  await cleanupRunStateTest();
});

const XML = [
  '<testsuites>',
  '<testcase name="adds an item" file="test/cart.test.ts"/>',
  '<testcase name="drops an item" file="test/cart.test.ts"><failure message="no"/></testcase>',
  '</testsuites>',
].join('');

interface StoredRow {
  item: string;
  ok: boolean;
  note: string | null;
}

function storedRows(state: RunStateFixture): StoredRow[] {
  return state.rows('SELECT item, ok, note FROM check_rows ORDER BY id').map((row) => ({
    item: String(row.item),
    ok: Number(row.ok) === 1,
    note: row.note === null ? null : String(row.note),
  }));
}

function plantReport(state: RunStateFixture, xml: string): void {
  mkdirSync(join(state.fx.repo.path, 'reports'), { recursive: true });
  writeFileSync(join(state.fx.repo.path, 'reports', 'junit.xml'), xml);
}

/** `writes` is the report the test command itself writes. */
async function runTestGate(state: RunStateFixture, reportPath?: string, writes?: string): Promise<void> {
  await runGate({
    env: state.context.env,
    deps: state.fx.deps,
    log: state.fx.log,
    reader: state.fx.reader,
    repo: 'example-frontend',
    ticket: 'FE-123',
    runId: 'run-1',
    gate: 'test',
    command: 'npm test',
    cwd: state.fx.repo.path,
    timeoutMs: 60_000,
    reportPath,
    run: () => {
      if (writes !== undefined) plantReport(state, writes);
      return Promise.resolve({ exitCode: 0, output: 'ok\n', timedOut: false });
    },
  });
}

test('a test gate stores one row per report test and copies the xml', async () => {
  const state = runStateFixture();

  await runTestGate(state, 'reports/junit.xml', XML);

  expect(storedRows(state)).toEqual([
    { item: 'gates.test', ok: true, note: 'exit 0' },
    { item: 'gates.test_report', ok: true, note: 'parsed' },
    { item: 'test/cart.test.ts::adds an item', ok: true, note: 'passed' },
    { item: 'test/cart.test.ts::drops an item', ok: false, note: 'failed' },
  ]);
  expect(state.rows("SELECT status FROM events WHERE type = 'gate'")[0]?.status).toBe('ok');
  const payload = JSON.parse(String(state.rows("SELECT payload_json FROM events WHERE type = 'gate'")[0]?.payload_json));
  expect(payload).toEqual({
    command: 'npm test',
    exit_code: 0,
    timed_out: false,
    log_path: 'runs/run-1/evidence/gates/test-1.log',
  });
  const xmlPath = join(state.runFolder, 'runs', 'run-1', 'evidence', 'gates', 'test-1.xml');
  expect(readFileSync(xmlPath, 'utf8')).toBe(XML);
  expect(statSync(xmlPath).mode & 0o777).toBe(0o600);
});

test('a missing report stores only gates.test', async () => {
  const state = runStateFixture();

  await runTestGate(state, 'reports/junit.xml');

  expect(storedRows(state)).toEqual([{ item: 'gates.test', ok: true, note: 'exit 0' }]);
  expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'gates', 'test-1.xml'))).toBe(false);
});

test('a report left by an earlier run does not count when the command writes none', async () => {
  const state = runStateFixture();
  plantReport(state, XML);

  await runTestGate(state, 'reports/junit.xml');

  expect(storedRows(state)).toEqual([{ item: 'gates.test', ok: true, note: 'exit 0' }]);
});

test('a second test gate still writes test-2.log', async () => {
  const state = runStateFixture();

  await runTestGate(state, 'reports/junit.xml', XML);
  await runTestGate(state, 'reports/junit.xml', XML);

  const logs = state.rows("SELECT payload_json FROM events WHERE type = 'gate' ORDER BY id").map((row) => {
    const payload = JSON.parse(String(row.payload_json)) as { log_path: string };
    return payload.log_path;
  });
  expect(logs).toEqual(['runs/run-1/evidence/gates/test-1.log', 'runs/run-1/evidence/gates/test-2.log']);
  expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'gates', 'test-2.xml'))).toBe(true);
});
