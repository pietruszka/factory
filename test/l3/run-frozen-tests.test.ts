import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { openBudget } from '../../src/cost/budget.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import type { RunInput } from '../../src/event-log/open.js';
import { createRecordingCodeHost, type RecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runFrozenTests } from '../../src/run/frozen-tests.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { plantReport, writePlantedReport } from '../support/junit-report.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';
import { scopeConfig } from '../support/write-scope.js';

const PLAN_BODY =
  '---\nallowed_paths:\n  - src/app.ts\n  - src/new-file.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/a.test.ts::first criterion"\n  - ac: 2\n    test: "test/b.test.ts::second criterion"\nopen_questions: []\n---\n\n# Plan\n\nTwo criteria.\n';
const PACK =
  '{"criteria":[{"ac":1,"text":"First criterion"},{"ac":2,"text":"Second criterion"}],"protected_globs":[]}\n';
const OPENED = 'Opened draft PR #1 for FE-123 (run run-1) on factory/FE-123-run-1: https://example.invalid/example.invalid/example-org/example-frontend/pull/1.';
const STATUS = 'factory status FE-123';
const TESTS_BREACH = 'The write_tests step for FE-123 stopped as breach. It changed src/app.ts.';
const CHECK_NEXT = 'Check the run with `factory status FE-123`.';
const MISSING_B = 'The write_tests step for FE-123 did not leave a regular file for criterion 2 (test/b.test.ts).';
const BUILD_BREACH = 'The build step for FE-123 stopped as breach. It changed test/a.test.ts.';
const BUILD_BUDGET = 'The build step for FE-123 stopped as budget.';
const MISSING_NEXT =
  'A mapped acceptance test is missing from the worktree. Fix the plan or the missing file, then inspect the worktree.';
const RECORD_INVALID = 'The frozen-tests record for FE-123 cannot be read.';
const FIRST_SHA = '8b6bee484890508540a39a8d99813f2657b4dd7d4226ca4372b17b95c4a2beb3';
const SECOND_SHA = 'bb63277b585299ee2876e0f67143482229da9d9f6961c4819e8afb87f643e539';
const FIRST_BODY = '// first criterion test\n';
const SECOND_BODY = '// second criterion test\n';
const FROZEN_LINE = 'Frozen tests (read-only, make them pass): test/a.test.ts, test/b.test.ts.';
const RECORD =
  '{\n  "files": [\n    {\n      "path": "test/a.test.ts",\n      "sha256": "8b6bee484890508540a39a8d99813f2657b4dd7d4226ca4372b17b95c4a2beb3"\n    },\n    {\n      "path": "test/b.test.ts",\n      "sha256": "bb63277b585299ee2876e0f67143482229da9d9f6961c4819e8afb87f643e539"\n    }\n  ]\n}\n';
const AC_CHECKS = [
  { ac: 1, test: 'test/a.test.ts::first criterion' },
  { ac: 2, test: 'test/b.test.ts::second criterion' },
];
const STORED_DIGEST = '681db3c98a256778211c5b3f18336dfc4f182b05ebd573df3040f4282a1a2ac5';
const STORED_TICKET = {
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description.',
  acceptanceCriteria: 'Given a run folder, intake writes ticket.json.',
  status: 'To Do',
  labels: ['flow-a'],
};
const COST = { rateTable: {}, minutes: 30, expectedUsage: [] };

interface ArrangeOptions {
  /** The ticket and its stored digest, when not `STORED_TICKET`. */
  stored?: { ticket: typeof STORED_TICKET; digest: string };
  run?: Partial<RunInput>;
  plan?: string;
  pack?: string;
  /** Files the repo already has in the base commit. */
  files?: Readonly<Record<string, string>>;
}

interface StepScenarios {
  write_tests: string;
  build: string;
}

interface StopExpect {
  exit: number;
  code: string;
  message: string;
  nextCommand: string;
}

interface CheckRow {
  item: string;
  ok: boolean;
}

interface PlanCheckInput {
  ac: number;
  test?: string;
}

let previousFactoryHome: string | undefined;
let previousHome: string | undefined;

beforeEach(() => {
  previousFactoryHome = process.env.FACTORY_HOME;
  previousHome = process.env.HOME;
});

afterEach(async () => {
  const saved: Array<[string, string | undefined]> = [
    ['FACTORY_HOME', previousFactoryHome],
    ['HOME', previousHome],
  ];
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await cleanupRunStateTest();
});

const repoYaml = (state: RunStateFixture): string => join(state.fx.sb.home, 'repos', 'example-frontend.yaml');

/** Makes preflight pass: a lockfile, the three scripts, `gates_cwd`, and the model roles in the global config. */
function readyRepo(state: RunStateFixture): void {
  writeFileSync(join(state.fx.repo.path, 'package-lock.json'), '');
  writeFileSync(
    join(state.fx.repo.path, 'package.json'),
    `${JSON.stringify({ name: 'example-frontend', private: true, scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' } }, null, 2)}\n`,
  );
  appendFileSync(repoYaml(state), 'gates_cwd: .\n');
  appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
}

/** An approved plan, an unchanged ticket, a worktree and `awaiting_approval`, ready for `factory run`. */
function arrange(opts: ArrangeOptions = {}): RunStateFixture {
  const state = runStateFixture(opts);
  pointEnvAt(state);
  readyRepo(state);
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), opts.plan ?? PLAN_BODY);
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), opts.pack ?? PACK);
  writeFileSync(
    join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
    `${JSON.stringify({ ticket: opts.stored?.ticket ?? STORED_TICKET, hash: { algorithm: 'sha256', digest: opts.stored?.digest ?? STORED_DIGEST } }, null, 2)}\n`,
  );
  injectApproval(state);
  createWorktree(state.fx.options());
  state.arrange('awaiting_approval');
  return state;
}

/** One runtime that plays `write_tests` and `build` from their own scenarios. `requests` is every start, in order. */
function byStep(state: RunStateFixture, scenarios: StepScenarios): { runtime: WorkerRuntime; requests: StepRequest[] } {
  const testsWorker = state.scenarioRuntime(scenarios.write_tests);
  const buildWorker = state.scenarioRuntime(scenarios.build);
  const reviewWorker = state.scenarioRuntime('review-approve');
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: testsWorker.runtime.id,
    capabilities: () => testsWorker.runtime.capabilities(),
    detectVersion: () => testsWorker.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      if (['review-1', 'review-2', 'review-3'].includes(request.stepId)) return reviewWorker.runtime.start(request);
      const chosen = request.stepId === 'build' ? buildWorker.runtime : testsWorker.runtime;
      return chosen.start(request);
    },
  };
  return { runtime, requests };
}

/** `factory run FE-123` with a passing install, playing `scenarios` by step. */
async function run(
  state: RunStateFixture,
  scenarios: StepScenarios,
  ticket = STORED_TICKET,
): Promise<{ result: CliRun; requests: StepRequest[]; codeHost: RecordingCodeHost }> {
  const { runtime, requests } = byStep(state, scenarios);
  pointEnvAt(state);
  writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
    git(state.fx.repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
  }
  const codeHost = createRecordingCodeHost({});
  codeHost.allow('push');
  codeHost.allow('openDraftPr');
  const command = createRunCommand({
    codeHost,
    deps: state.fx.deps,
    source: createRecordingTicketSource({ tickets: { 'FE-123': ticket } }),
    runtime: () => runtime,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: (_command, { cwd }) => {
      writePlantedReport(cwd);
      return Promise.resolve({ exitCode: 0, output: '', timedOut: false });
    },
    cost: COST,
  });
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests, codeHost };
}

const lockfileRows = (state: RunStateFixture) => state.rows("SELECT item, ok, note FROM check_rows WHERE gate = 'lockfile'");

function expectOpened(result: CliRun): void {
  expect(result.exitCode, result.stderr).toBe(0);
  const envelope = parseEnvelope(result);
  expect(envelope.ok).toBe(true);
  expect(envelope.message).toBe(OPENED);
  expect(envelope.errors).toEqual([]);
  expect(envelope.next_command).toBeNull();
}

function expectStop(result: CliRun, expected: StopExpect): void {
  expect(result.exitCode, result.stderr).toBe(expected.exit);
  const envelope = parseEnvelope(result);
  expect(envelope.errors[0]).toMatchObject({ code: expected.code, message: expected.message });
  expect(envelope.next_command).toBe(expected.nextCommand);
}

function checkRows(state: RunStateFixture): CheckRow[] {
  return state.rows('SELECT item, ok FROM check_rows ORDER BY id').map((row) => ({
    item: String(row.item),
    ok: Number(row.ok) === 1,
  }));
}

function stopPayloads(state: RunStateFixture): unknown[] {
  return state.rows("SELECT payload_json FROM events WHERE type = 'run_stop' ORDER BY id").map((row) =>
    JSON.parse(String(row.payload_json)),
  );
}

const recordPath = (state: RunStateFixture): string => join(state.runFolder, 'runs', 'run-1', 'frozen-tests.json');

/** A parsed report for the two named tests, ignored by git so it is not a plan change. */
function enableReport(
  state: RunStateFixture,
  cases = '<testcase name="first criterion" file="test/a.test.ts"/><testcase name="second criterion" file="test/b.test.ts"/>',
): void {
  const yaml = repoYaml(state);
  writeFileSync(yaml, readFileSync(yaml, 'utf8').replace('  test: npm test\n', '  test: npm test\n  test_report: reports/junit.xml\n'));
  const exclude = git(state.worktree, 'rev-parse', '--git-path', 'info/exclude');
  const excludePath = exclude.startsWith('/') ? exclude : join(state.worktree, exclude);
  mkdirSync(dirname(excludePath), { recursive: true });
  appendFileSync(excludePath, 'reports/\n');
  plantReport(state.worktree, `<testsuites>${cases}</testsuites>`);
}

/** The options of a direct `runFrozenTests` call on `state`, with nothing protected and nothing overridden. */
function frozenOptions(state: RunStateFixture, runtime: WorkerRuntime, acChecks: readonly PlanCheckInput[] = AC_CHECKS) {
  const tempDir = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  return {
    cwd: state.worktree,
    model: 'gpt-5.3-codex-high',
    planPath: join(state.runFolder, 'runs', 'run-1', 'plan.md'),
    pack: {
      path: join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'),
      criteria: [
        { ac: 1, text: 'First criterion' },
        { ac: 2, text: 'Second criterion' },
      ],
      protectedGlobs: [],
    },
    acChecks,
    runtime,
    writeScope: { config: scopeConfig(), tempDir },
    budget: openBudget(state.run, COST),
  };
}

describe('frozen acceptance tests', () => {
  test('a tests step records both sha256 literals', async () => {
    const state = arrange();
    enableReport(state);

    const { result, codeHost } = await run(state, { write_tests: 'tests-both', build: 'build-edit' });

    expect(readFileSync(recordPath(state), 'utf8')).toBe(RECORD);
    expectOpened(result);
    expect(JSON.stringify(codeHost.calls.find((call) => call.method === 'openDraftPr')?.args)).toContain(
      '| 1 | test/a.test.ts::first criterion |',
    );
    const events = state.rows("SELECT status, payload_json FROM events WHERE type = 'frozen_tests'");
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe('ok');
    expect(JSON.parse(String(events[0]?.payload_json))).toEqual({
      files: [
        { path: 'test/a.test.ts', sha256: FIRST_SHA },
        { path: 'test/b.test.ts', sha256: SECOND_SHA },
      ],
    });
  });

  test('a tests step that writes outside the mapped paths ends breach', async () => {
    const state = arrange();

    const { result, requests } = await run(state, { write_tests: 'tests-outside', build: 'build-edit' });

    expectStop(result, { exit: 3, code: 'tests_breach', message: TESTS_BREACH, nextCommand: STATUS });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'write_tests', next: CHECK_NEXT });
    expect(state.status()).toBe('breach');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.stepId).toBe('write_tests');
    expect(checkRows(state)).toContainEqual({ item: 'src/app.ts', ok: false });
    expect(existsSync(recordPath(state))).toBe(false);
  });

  test('a tests step that ends needs_human saves one stop that names resume', async () => {
    const state = arrange();

    const { result } = await run(state, { write_tests: 'fail', build: 'build-edit' });

    expectStop(result, { exit: 1, code: 'tests_stopped', message: 'The write_tests step for FE-123 stopped as needs_human.', nextCommand: STATUS });
    expect(stopPayloads(state)).toEqual([{ next: 'factory resume FE-123' }]);
  });

  test('a tests step that writes one of two tests stops needs_human', async () => {
    const state = arrange();

    const { result, requests } = await run(state, { write_tests: 'tests-one', build: 'build-edit' });

    expectStop(result, { exit: 1, code: 'frozen_test_missing', message: MISSING_B, nextCommand: STATUS });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'write_tests', next: MISSING_NEXT });
    expect(state.status()).toBe('needs_human');
    expect(stopPayloads(state)).toEqual([{ next: MISSING_NEXT }]);
    expect(existsSync(recordPath(state))).toBe(false);
    expect(requests).toHaveLength(1);
  });

  test('a build step that edits a frozen test ends breach', async () => {
    const state = arrange();

    const { result, requests } = await run(state, { write_tests: 'tests-both', build: 'build-edit-frozen' });

    expectStop(result, { exit: 3, code: 'build_breach', message: BUILD_BREACH, nextCommand: STATUS });
    expect(state.status()).toBe('breach');
    expect(checkRows(state)).toContainEqual({ item: 'test/a.test.ts', ok: false });
    expect(readFileSync(join(state.worktree, 'test', 'a.test.ts'), 'utf8')).toBe(FIRST_BODY);
    expect(requests).toHaveLength(2);
  });

  test('a build step that edits only source continues', async () => {
    const state = arrange();
    enableReport(state);

    const { result, requests } = await run(state, { write_tests: 'tests-both', build: 'build-edit' });

    expectOpened(result);
    expect(requests.map((request) => request.stepId)).toEqual(['write_tests', 'build', 'review-1']);
    expect(requests.map((request) => request.role)).toEqual(['builder', 'builder', 'reviewer']);
    expect(requests[1]?.prompt).toContain(FROZEN_LINE);
    expect(requests[0]?.prompt).toContain('criterion 1: test/a.test.ts::first criterion');
    expect(requests[0]?.prompt).toContain('criterion 2: test/b.test.ts::second criterion');
    expect(requests[0]?.prompt).toContain('Write no code under test and no plan.md.');
    expect(readFileSync(join(state.worktree, 'test', 'a.test.ts'), 'utf8')).toBe(FIRST_BODY);
    expect(readFileSync(join(state.worktree, 'test', 'b.test.ts'), 'utf8')).toBe(SECOND_BODY);
  });

  test('a build step that deletes a frozen test ends breach', async () => {
    const state = arrange();

    const { result } = await run(state, { write_tests: 'tests-both', build: 'build-delete-frozen' });

    expectStop(result, { exit: 3, code: 'build_breach', message: BUILD_BREACH, nextCommand: STATUS });
    expect(state.status()).toBe('breach');
    expect(checkRows(state)).toContainEqual({ item: 'test/a.test.ts', ok: false });
    expect(readFileSync(join(state.worktree, 'test', 'a.test.ts'), 'utf8')).toBe(FIRST_BODY);
  });

  test('the tests step and the build step share one run cap', async () => {
    const state = arrange({ run: { cap_usd_effective: 1.5 } });

    const { result, requests } = await run(state, { write_tests: 'tests-both', build: 'build-edit' });

    expectStop(result, { exit: 1, code: 'build_stopped', message: BUILD_BUDGET, nextCommand: STATUS });
    expect(state.status()).toBe('budget');
    expect(requests.map((request) => request.stepId)).toEqual(['write_tests', 'build']);
    const sum = state.rows("SELECT SUM(cost_usd) AS total FROM events WHERE run_id = 'run-1'");
    expect(Number(sum[0]?.total)).toBe(2);
  });

  test('a second runFrozenTests call skips write_tests and keeps the record', async () => {
    const state = arrange();
    const worker = state.scenarioRuntime('tests-both');
    const options = frozenOptions(state, worker.runtime);

    await runFrozenTests(state.run, options);
    expect(readFileSync(recordPath(state), 'utf8')).toBe(RECORD);
    const second = await runFrozenTests(state.run, options);

    expect(readFileSync(recordPath(state), 'utf8')).toBe(RECORD);
    expect(worker.requests).toHaveLength(1);
    expect(worker.requests[0]?.stepId).toBe('write_tests');
    expect(second.skipped).toEqual(['write_tests']);
    expect(second.paths).toEqual(['test/a.test.ts', 'test/b.test.ts']);
  });

  test('an approved plan whose allowed path can never match stops before write_tests', async () => {
    const plan =
      '---\nallowed_paths:\n  - ./src/**\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/a.test.ts::first criterion"\n  - ac: 2\n    test: "test/b.test.ts::second criterion"\nopen_questions: []\n---\n\n# Plan\n\nTwo criteria.\n';
    const state = arrange({ plan });

    const { result, requests } = await run(state, { write_tests: 'tests-both', build: 'build-edit' });

    expect(result.exitCode, result.stderr).toBe(2);
    expect(parseEnvelope(result).errors[0]).toMatchObject({
      code: 'plan_invalid',
      message: 'plan.md allowed_paths entry "./src/**" has a "." segment; write it relative to the worktree.',
    });
    expect(parseEnvelope(result).next_command).toBe('factory approve FE-123');
    expect(requests).toEqual([]);
    expect(state.rows("SELECT step FROM steps WHERE step = 'write_tests'")).toEqual([]);
    expect(state.status()).toBe('awaiting_approval');
  });

  test('a frozen record that is not json is frozen_record_invalid', async () => {
    const state = arrange();
    const worker = state.scenarioRuntime('tests-both');
    const options = frozenOptions(state, worker.runtime);
    await runFrozenTests(state.run, options);
    writeFileSync(recordPath(state), 'not json');

    await expect(runFrozenTests(state.run, options)).rejects.toMatchObject({
      code: 'frozen_record_invalid',
      exitCode: 2,
      where: 'frozen-tests.json',
      message: RECORD_INVALID,
      next: 'The record is not valid. Inspect the run folder.',
      nextCommand: STATUS,
    });
    expect(worker.requests).toHaveLength(1);
    expect(state.status()).toBe('building');
    expect(readFileSync(recordPath(state), 'utf8')).toBe('not json');
  });
});

describe('flow H writes no tests (FAC-243)', () => {
  const arrangeChore = () =>
    arrange({
      run: { flow: 'H', tier: 'T0' },
      plan: '---\nallowed_paths:\n  - src/app.ts\n  - src/new-file.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "src/todos.test.ts::adds a todo"\nopen_questions: []\n---\n\n# Goal\n\nOne chore.\n',
      pack: '{"criteria":[{"ac":1,"text":"First criterion"}],"protected_globs":[]}\n',
      files: { 'src/todos.test.ts': '// adds a todo\n' },
    });

  test('an approved chore starts with the builder and its mapped test is checked, not frozen', async () => {
    const state = arrangeChore();
    enableReport(state, '<testcase name="adds a todo" file="src/todos.test.ts"/>');

    const { result, requests } = await run(state, { write_tests: 'tests-both', build: 'build-edit' });

    expectOpened(result);
    expect(state.status()).toBe('passed');
    expect(requests.map((request) => request.stepId)).toEqual(['build', 'review-1']);
    expect(state.rows("SELECT step FROM steps WHERE step = 'write_tests'")).toEqual([]);
    expect(existsSync(recordPath(state))).toBe(false);
    expect(state.rows("SELECT id FROM events WHERE type = 'frozen_tests'")).toEqual([]);
    expect(state.rows("SELECT item, ok, note FROM check_rows WHERE gate = 'ac_check'")).toEqual([{ item: 'ac-1', ok: 1, note: null }]);
    expect(lockfileRows(state)).toEqual([{ item: 'lockfile', ok: 1, note: 'lockfile unchanged' }]);
  });

  test('a chore whose plan changed after the approval does not build', async () => {
    const state = arrangeChore();
    appendFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), '\nA hand edit.\n');

    const { result, requests } = await run(state, { write_tests: 'tests-both', build: 'build-edit' });

    expectStop(result, {
      exit: 2,
      code: 'plan_changed_since_approval',
      message: 'Run run-1 is not approved for the current plan.md, so it cannot start building.',
      nextCommand: 'factory approve FE-123',
    });
    expect(requests).toEqual([]);
    expect(state.status()).toBe('awaiting_approval');
  });
});

describe('flow H lockfile check (FAC-244)', () => {
  const ticket = {
    ...STORED_TICKET,
    summary: 'Bump eslint to 9.2.0',
    description: 'Patch bump.',
    acceptanceCriteria: 'eslint is 9.2.0 and npm test passes.',
    labels: ['chore'],
  };
  const arrangeBump = () => {
    const state = arrange({
      run: { flow: 'H', tier: 'T0' },
      plan: '---\nallowed_paths:\n  - package-lock.json\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Goal\n\nBump eslint.\n',
      pack: '{"criteria":[{"ac":1,"text":"First criterion"}],"protected_globs":["package-lock.json"]}\n',
      files: {
        'package-lock.json':
          '{"lockfileVersion":3,"packages":{"":{"devDependencies":{"eslint":"9.1.0","vitest":"3.0.0"}},"node_modules/eslint":{"version":"9.1.0","dependencies":{"espree":"10.0.0"}},"node_modules/espree":{"version":"10.0.0"},"node_modules/vitest":{"version":"3.0.0"}}}\n',
      },
      stored: { ticket, digest: 'd0d523c7a98f465cd8e85b88608a3b9e91bde6b10ed27907e58b429ac619e8f1' },
    });
    appendFileSync(repoYaml(state), 'protected_globs:\n  - package-lock.json\n');
    return state;
  };

  test('a bump of the named package opens a chore draft and the report says there is no build gate', async () => {
    const state = arrangeBump();

    const { result, codeHost } = await run(state, { write_tests: 'fix-ok', build: 'chore-lock-eslint' }, ticket);

    expectOpened(result);
    expect(lockfileRows(state)).toEqual([{ item: 'package-lock.json', ok: 1, note: null }]);
    expect(codeHost.calls.find((call) => call.method === 'openDraftPr')?.args).toMatchObject({ title: 'chore(FE-123): Bump eslint to 9.2.0' });
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).toContain('- The build gate is not configured (gates.build).');
  });

  test('an unintended package still changed after two fix loops stops needs_human with no draft', async () => {
    const state = arrangeBump();

    const { result, requests, codeHost } = await run(state, { write_tests: 'fix-ok', build: 'chore-lock-vitest' }, ticket);

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: 'Verifiers for FE-123 failed on lockfile: package-lock.json: unintended packages: vitest.',
      nextCommand: 'factory status FE-123',
    });
    expect(requests.map((request) => request.stepId)).toEqual(['build', 'verify-fix-1', 'verify-fix-2']);
    expect(state.status()).toBe('needs_human');
    expect(codeHost.calls).toEqual([]);
  });
});
