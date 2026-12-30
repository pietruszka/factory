import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openBudget } from '../../src/cost/budget.js';
import { createRecordingCodeHost, type RecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { approvalHash } from '../../src/run-folder/progress.js';
import { runFrozenTests } from '../../src/run/frozen-tests.js';
import { writeSecureFile } from '../../src/run-folder/files.js';
import type { Run } from '../../src/session/run.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { plantReport, writePlantedReport } from '../support/junit-report.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { git, gitSucceeds } from '../support/work-repo.js';
import { scopeConfig } from '../support/write-scope.js';

const PLAN_BODY =
  '---\nallowed_paths:\n  - src/app.ts\n  - src/new-file.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/a.test.ts::first criterion"\n  - ac: 2\n    test: "test/b.test.ts::second criterion"\nopen_questions: []\n---\n\n# Plan\n\nTwo criteria.\n';
const PACK =
  '{"criteria":[{"ac":1,"text":"First criterion"},{"ac":2,"text":"Second criterion"}],"protected_globs":[]}\n';
const FIRST_BODY = '// first criterion test\n';
const SECOND_BODY = '// second criterion test\n';
const STALE_SHA = '0'.repeat(64);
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
const AC_CHECKS = [
  { ac: 1, test: 'test/a.test.ts::first criterion' },
  { ac: 2, test: 'test/b.test.ts::second criterion' },
];

interface StepScenarios {
  write_tests: string;
  build: string;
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

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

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

/** An approved plan and an unchanged ticket in this run's folder. */
function writePlan(state: RunStateFixture, runId = 'run-1'): void {
  const folder = openRunFolder(state.fx.sb.env, { repo: 'example-frontend', ticket: 'FE-123' }).run(runId);
  folder.create();
  writeFileSync(join(folder.path, 'plan.md'), PLAN_BODY);
  mkdirSync(join(folder.path, 'context'), { recursive: true });
  writeFileSync(join(folder.path, 'context', 'pack.json'), PACK);
  writeFileSync(
    join(folder.path, 'ticket.json'),
    `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
  );
}

/** `run-1` is finished. `run_0001` is the open run, with its own worktree. */
function laterRun(): { state: RunStateFixture; run: Run; worktree: string } {
  const state = runStateFixture();
  pointEnvAt(state);
  readyRepo(state);
  state.arrange('abandoned');
  state.fx.addRun({ run_id: 'run_0001', status: 'awaiting_approval', base_commit: state.fx.repo.baseCommit });
  const worktree = state.fx.expectedPath('FE-123', 'run_0001');
  createWorktree(state.fx.options({ runId: 'run_0001', baseCommit: state.fx.repo.baseCommit }));
  return { state, run: state.session.getRun('run_0001'), worktree };
}

/** Approves `run_0001` for the plan already in that run's folder. */
function approveLaterRun(state: RunStateFixture): void {
  const folder = join(state.runFolder, 'runs', 'run_0001');
  const planHash = approvalHash(readFileSync(join(folder, 'plan.md'), 'utf8'));
  const approvedAt = state.fx.deps.toIso(state.fx.deps.now());
  writeSecureFile(
    join(folder, 'plan.approved'),
    `hash: ${planHash}\napprover: example-approver\nclient: test\napproved_at: ${approvedAt}\n`,
  );
  state.fx.log.appendApproval({
    run_id: 'run_0001',
    plan_hash: planHash,
    approver: 'example-approver',
    client: 'test',
    approved_at: approvedAt,
  });
}

/** A parsed report for the two named tests, ignored by git so it is not a plan change. */
function enableReport(worktree: string): void {
  const exclude = git(worktree, 'rev-parse', '--git-path', 'info/exclude');
  const excludePath = exclude.startsWith('/') ? exclude : join(worktree, exclude);
  mkdirSync(dirname(excludePath), { recursive: true });
  appendFileSync(excludePath, 'reports/\n');
  plantReport(
    worktree,
    '<testsuites><testcase name="first criterion" file="test/a.test.ts"/><testcase name="second criterion" file="test/b.test.ts"/></testsuites>',
  );
}

/** The earlier run's freeze record, with hashes that match neither file `write_tests` will write. */
function plantStaleFreeze(state: RunStateFixture): void {
  const files = [
    { path: 'test/a.test.ts', sha256: STALE_SHA },
    { path: 'test/b.test.ts', sha256: STALE_SHA },
  ];
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'frozen-tests.json'), `${JSON.stringify({ files }, null, 2)}\n`);
  state.fx.log.appendEvent({ run_id: 'run-1', type: 'frozen_tests', status: 'ok', payload: { files } });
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
async function runTicket(
  state: RunStateFixture,
  scenarios: StepScenarios,
): Promise<{ result: CliRun; requests: StepRequest[]; codeHost: RecordingCodeHost }> {
  const { runtime, requests } = byStep(state, scenarios);
  pointEnvAt(state);
  writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
    git(state.fx.repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
  }
  const yaml = repoYaml(state);
  writeFileSync(yaml, readFileSync(yaml, 'utf8').replace('  test: npm test\n', '  test: npm test\n  test_report: reports/junit.xml\n'));
  const codeHost = createRecordingCodeHost({});
  codeHost.allow('push');
  codeHost.allow('openDraftPr');
  const command = createRunCommand({
    codeHost,
    deps: state.fx.deps,
    source: createRecordingTicketSource({ tickets: { 'FE-123': STORED_TICKET } }),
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

describe('a later run of the same ticket', () => {
  test('hashes its own write_tests output and ac_check passes', async () => {
    const { state, worktree } = laterRun();
    writePlan(state, 'run_0001');
    approveLaterRun(state);
    plantStaleFreeze(state);
    enableReport(worktree);

    const { result, requests } = await runTicket(state, { write_tests: 'tests-both', build: 'build-edit' });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result).message).toContain('run run_0001');
    expect(String(state.rows("SELECT status FROM runs WHERE run_id = 'run_0001'")[0]?.status)).toBe('passed');
    const record = JSON.parse(readFileSync(join(state.runFolder, 'runs', 'run_0001', 'frozen-tests.json'), 'utf8')) as {
      files: Array<{ path: string; sha256: string }>;
    };
    expect(record.files).toEqual([
      { path: 'test/a.test.ts', sha256: sha256(FIRST_BODY) },
      { path: 'test/b.test.ts', sha256: sha256(SECOND_BODY) },
    ]);
    const frozen = state.rows("SELECT run_id, payload_json FROM events WHERE type = 'frozen_tests' ORDER BY id");
    expect(frozen.map((row) => String(row.run_id))).toEqual(['run-1', 'run_0001']);
    expect(JSON.parse(String(frozen[1]?.payload_json))).toEqual({ files: record.files });
    expect(requests.map((request) => request.stepId)).not.toContain('verify-fix-1');
    const checks = state.rows("SELECT item, ok FROM check_rows WHERE gate = 'ac_check' AND item IN ('ac-1', 'ac-2') ORDER BY id");
    expect(checks.map((row) => ({ item: String(row.item), ok: Number(row.ok) === 1 }))).toEqual([
      { item: 'ac-1', ok: true },
      { item: 'ac-2', ok: true },
    ]);
  });

  test('a second freeze of the same run keeps the record after a test file changes', async () => {
    const { state, run, worktree } = laterRun();
    writePlan(state, 'run_0001');
    const worker = state.scenarioRuntime('tests-both');
    const tempDir = join(state.fx.sb.tmp, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const options = {
      cwd: worktree,
      model: 'gpt-5.3-codex-high',
      planPath: join(state.runFolder, 'runs', 'run_0001', 'plan.md'),
      pack: { path: join(state.runFolder, 'runs', 'run_0001', 'context', 'pack.json'), criteria: [], protectedGlobs: [] },
      acChecks: AC_CHECKS,
      runtime: worker.runtime,
      writeScope: { config: scopeConfig(), tempDir },
      budget: openBudget(run, COST),
    };

    await runFrozenTests(run, options);
    appendFileSync(join(worktree, 'test', 'a.test.ts'), '// edited after freeze\n');
    const second = await runFrozenTests(run, options);

    const record = JSON.parse(readFileSync(join(state.runFolder, 'runs', 'run_0001', 'frozen-tests.json'), 'utf8')) as {
      files: Array<{ sha256: string }>;
    };
    expect(record.files[0]?.sha256).toBe(sha256(FIRST_BODY));
    expect(readFileSync(join(worktree, 'test', 'a.test.ts'), 'utf8')).not.toBe(FIRST_BODY);
    expect(second.skipped).toEqual(['write_tests']);
    expect(worker.requests).toHaveLength(1);
    expect(state.rows("SELECT id FROM events WHERE run_id = 'run_0001' AND type = 'frozen_tests'")).toHaveLength(1);
  });

  test('a budget stop rewrites report.md for this run', async () => {
    const state = runStateFixture({ run: { cap_usd_effective: 1.5 } });
    pointEnvAt(state);
    readyRepo(state);
    writePlan(state);
    const planHash = approvalHash(readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), 'utf8'));
    const approvedAt = state.fx.deps.toIso(state.fx.deps.now());
    writeSecureFile(
      join(state.runFolder, 'runs', 'run-1', 'plan.approved'),
      `hash: ${planHash}\napprover: example-approver\nclient: test\napproved_at: ${approvedAt}\n`,
    );
    state.fx.log.appendApproval({
      run_id: 'run-1',
      plan_hash: planHash,
      approver: 'example-approver',
      client: 'test',
      approved_at: approvedAt,
    });
    createWorktree(state.fx.options());
    state.arrange('awaiting_approval');
    writeFileSync(join(state.runFolder, 'report.md'), '# Run report: FE-123\n\n- **Run id:** run_0000\n');
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), '# Run report: FE-123\n\n- **Run id:** run_0000\n');

    const { result } = await runTicket(state, { write_tests: 'tests-both', build: 'build-edit' });

    expect(result.exitCode, result.stderr).toBe(1);
    expect(state.status()).toBe('budget');
    const report = readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8');
    expect(readFileSync(join(state.runFolder, 'report.md'), 'utf8')).toContain('run_0000');
    expect(report).toContain('- **Run id:** run-1');
    expect(report).toContain('factory resume FE-123');
    expect(report).toContain('--cap');
    expect(report).not.toContain('run_0000');
  });
});
