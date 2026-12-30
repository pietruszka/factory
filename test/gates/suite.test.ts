import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { loadConfig } from '../../src/config/load.js';
import type { Config } from '../../src/config/schema.js';
import { openBudget, type Budget } from '../../src/cost/budget.js';
import type { GateRunner } from '../../src/gates/gate.js';
import { openGateSuite, type ConfiguredGate } from '../../src/gates/suite.js';
import { plantReport, writePlantedReport } from '../support/junit-report.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';

afterEach(async () => {
  await cleanupRunStateTest();
});

const COST = { rateTable: {}, minutes: 30, expectedUsage: [] };
const CUT = '[earlier output cut; last 8000 characters follow]';
const FIX_LINE = 'Fix the failure. Change only allowed paths. Do not edit a frozen test.';
const XML = [
  '<testsuites>',
  '<testcase name="adds an item" file="test/cart.test.ts"/>',
  '<testcase name="drops an item" file="test/cart.test.ts"><failure message="no"/></testcase>',
  '</testsuites>',
].join('');

interface Seen {
  command: string;
  cwd: string;
  timeoutMs: number;
}

function markDevHome(state: RunStateFixture): void {
  writeFileSync(join(state.fx.sb.home, '.factory-dev-home'), 'factory dev home marker\n');
}

function repoYaml(state: RunStateFixture): string {
  return join(state.fx.sb.home, 'repos', 'example-frontend.yaml');
}

function load(state: RunStateFixture): Config {
  return loadConfig({ env: state.fx.sb.env, repoPath: state.fx.repo.path }).config;
}

function stubBudget(remaining: () => number): Budget {
  return {
    remainingMs: remaining,
    enforce: () => undefined,
    record: () => false,
    spent: () => 0,
    raise: () => undefined,
  };
}

function recordingRunner(seen: Seen[], failOn?: string): GateRunner {
  return (command, options) => {
    seen.push({ command, cwd: options.cwd, timeoutMs: options.timeoutMs });
    writePlantedReport(options.cwd);
    if (failOn !== undefined && command === failOn) {
      return Promise.resolve({ exitCode: 1, output: `${command} failed\n`, timedOut: false });
    }
    return Promise.resolve({ exitCode: 0, output: 'ok\n', timedOut: false });
  };
}

function open(state: RunStateFixture, config: Config, gateRun: GateRunner, budget: Budget = openBudget(state.run, COST)) {
  return openGateSuite(state.run, { config, worktree: state.worktree, budget, gateRun });
}

test('a gate round runs configured commands in order, caps the timeout, and stops on the first failure', async () => {
  const state = runStateFixture();
  markDevHome(state);
  mkdirSync(join(state.worktree, 'packages', 'web'), { recursive: true });
  writeFileSync(
    repoYaml(state),
    [
      'match:',
      `  path: ${state.fx.repo.path}`,
      'base_branch: main',
      'package_manager: npm',
      'install: make install-deps',
      'gates:',
      '  lint: npm run lint',
      '  typecheck: npm run typecheck',
      '  test: npm test',
      '  build: npm run build',
      '  e2e: null',
      'gates_cwd: packages/web',
      '',
    ].join('\n'),
  );
  const config = load(state);
  config.gates.e2e = '';
  const seen: Seen[] = [];
  const remaining = [50_000, 20_000, 700_000];
  const failing: ConfiguredGate = { name: 'typecheck', command: 'npm run typecheck' };
  const suite = open(state, config, recordingRunner(seen, failing.command), stubBudget(() => remaining.shift() ?? 1));

  const failed = await suite.runAll();

  expect(failed).toEqual({ name: failing.name, note: 'exit 1', output: 'npm run typecheck failed\n' });
  expect(seen).toEqual([
    { command: 'npm run lint', cwd: join(state.worktree, 'packages', 'web'), timeoutMs: 50_000 },
    { command: 'npm run typecheck', cwd: join(state.worktree, 'packages', 'web'), timeoutMs: 20_000 },
  ]);
});

test('a gate round uses the 600000 ms ceiling when the run still has more wall-clock left', async () => {
  const state = runStateFixture();
  markDevHome(state);
  mkdirSync(state.worktree, { recursive: true });
  const seen: Seen[] = [];
  const suite = open(state, load(state), recordingRunner(seen));

  expect(await suite.runAll()).toBeUndefined();
  expect(seen).toEqual([
    { command: 'npm run lint', cwd: state.worktree, timeoutMs: 600_000 },
    { command: 'npm run typecheck', cwd: state.worktree, timeoutMs: 600_000 },
    { command: 'npm test', cwd: state.worktree, timeoutMs: 600_000 },
  ]);
});

test('a fix prompt keeps short output and cuts long output to the last 8000 characters', () => {
  const state = runStateFixture();
  markDevHome(state);
  const suite = open(state, load(state), recordingRunner([]));
  const short = 'lint failed\n';
  const long = `${'a'.repeat(3)}${'b'.repeat(8000)}`;

  expect(suite.fixPrompt({ name: 'lint', note: 'exit 1', output: short })).toBe(
    ['Gate gates.lint failed.', 'Reason: exit 1.', 'Output:', short, FIX_LINE].join('\n'),
  );
  expect(suite.fixPrompt({ name: 'test', note: 'exit 1', output: long })).toBe(
    ['Gate gates.test failed.', 'Reason: exit 1.', 'Output:', CUT, 'b'.repeat(8000), FIX_LINE].join('\n'),
  );
});

test('a missing test report is required only when a check names a test', () => {
  const state = runStateFixture();
  markDevHome(state);
  const omitted = open(state, load(state), recordingRunner([]));
  const withTest = [{ ac: 1, test: 'test/cart.test.ts::adds an item' }];
  const manual = [{ ac: 1, manual: 'checked by hand' }];

  expect(omitted.isTestReportMissing(withTest)).toBe(true);
  expect(omitted.isTestReportMissing(manual)).toBe(false);

  writeFileSync(
    repoYaml(state),
    [
      'match:',
      `  path: ${state.fx.repo.path}`,
      'base_branch: main',
      'package_manager: npm',
      'install: make install-deps',
      'gates:',
      '  lint: npm run lint',
      '  typecheck: npm run typecheck',
      '  test: npm test',
      '  test_report: null',
      '',
    ].join('\n'),
  );
  expect(open(state, load(state), recordingRunner([])).isTestReportMissing(withTest)).toBe(true);

  writeFileSync(
    repoYaml(state),
    [
      'match:',
      `  path: ${state.fx.repo.path}`,
      'base_branch: main',
      'package_manager: npm',
      'install: make install-deps',
      'gates:',
      '  lint: npm run lint',
      '  typecheck: npm run typecheck',
      '  test: npm test',
      '  test_report: reports/junit.xml',
      '',
    ].join('\n'),
  );
  expect(open(state, load(state), recordingRunner([])).isTestReportMissing(withTest)).toBe(false);
});

test('latest test rows are every check row on the latest test-gate event, or undefined when none ran', async () => {
  const state = runStateFixture();
  markDevHome(state);
  plantReport(state.worktree, XML);
  writeFileSync(
    repoYaml(state),
    [
      'match:',
      `  path: ${state.fx.repo.path}`,
      'base_branch: main',
      'package_manager: npm',
      'install: make install-deps',
      'gates:',
      '  lint: npm run lint',
      '  typecheck: npm run typecheck',
      '  test: npm test',
      '  test_report: reports/junit.xml',
      '',
    ].join('\n'),
  );
  const suite = open(state, load(state), recordingRunner([]));

  expect(suite.latestTestRows()).toBeUndefined();
  expect(await suite.runAll()).toBeUndefined();
  expect(suite.latestTestRows()).toEqual([
    { item: 'gates.test', ok: true, note: 'exit 0' },
    { item: 'gates.test_report', ok: true, note: 'parsed' },
    { item: 'test/cart.test.ts::adds an item', ok: true, note: 'passed' },
    { item: 'test/cart.test.ts::drops an item', ok: false, note: 'failed' },
  ]);
});
