import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createResumeCommand } from '../../src/cli/resume.js';
import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { writeSecureFile } from '../../src/run-folder/files.js';
import { approvalHash } from '../../src/run-folder/progress.js';
import { openFrozenTests } from '../../src/run/frozen-tests-handle.js';
import { transition } from '../../src/run-state/transition.js';
import type { Run } from '../../src/session/run.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';

const MANUAL_PLAN =
  '---\nallowed_paths:\n  - src/app.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nOne manual criterion.\n';
const MANUAL_PACK = '{"criteria":[{"ac":1,"text":"First criterion"}],"protected_globs":[]}\n';
const TEST_PLAN =
  '---\nallowed_paths:\n  - src/app.ts\n  - src/new-file.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/a.test.ts::first criterion"\n  - ac: 2\n    test: "test/b.test.ts::second criterion"\nopen_questions: []\n---\n\n# Plan\n\nTwo criteria.\n';
const TEST_PACK =
  '{"criteria":[{"ac":1,"text":"First criterion"},{"ac":2,"text":"Second criterion"}],"protected_globs":[]}\n';
const FIRST_BODY = '// first criterion test\n';
const SECOND_BODY = '// second criterion test\n';
const FIRST_SHA = '8b6bee484890508540a39a8d99813f2657b4dd7d4226ca4372b17b95c4a2beb3';
const SECOND_SHA = 'bb63277b585299ee2876e0f67143482229da9d9f6961c4819e8afb87f643e539';
const STALE_SHA = '0'.repeat(64);
const RECORD_INVALID = 'The frozen-tests record for FE-123 cannot be read.';
const STATUS = 'factory status FE-123';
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
const recordPath = (state: RunStateFixture, runId = 'run-1'): string => join(state.runFolder, 'runs', runId, 'frozen-tests.json');

function readyRepo(state: RunStateFixture): void {
  writeFileSync(join(state.fx.repo.path, 'package-lock.json'), '');
  writeFileSync(
    join(state.fx.repo.path, 'package.json'),
    `${JSON.stringify({ name: 'example-frontend', private: true, scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' } }, null, 2)}\n`,
  );
  appendFileSync(repoYaml(state), 'gates_cwd: .\n');
  appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
}

function writePlan(state: RunStateFixture, plan: string, pack: string, runId = 'run_0001'): void {
  mkdirSync(join(state.runFolder, 'runs', runId, 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', runId, 'plan.md'), plan);
  writeFileSync(join(state.runFolder, 'runs', runId, 'context', 'pack.json'), pack);
  writeFileSync(
    join(state.runFolder, 'runs', runId, 'ticket.json'),
    `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
  );
}

function laterRun(run: { cap_usd_effective?: number } = {}): { state: RunStateFixture; run: Run; worktree: string } {
  const state = runStateFixture();
  pointEnvAt(state);
  readyRepo(state);
  state.arrange('abandoned');
  state.fx.addRun({
    run_id: 'run_0001',
    status: 'awaiting_approval',
    base_commit: state.fx.repo.baseCommit,
    ...run,
  });
  const worktree = state.fx.expectedPath('FE-123', 'run_0001');
  createWorktree(state.fx.options({ runId: 'run_0001', baseCommit: state.fx.repo.baseCommit }));
  return { state, run: state.session.getRun('run_0001'), worktree };
}

function approveLaterRun(state: RunStateFixture): void {
  const planHash = approvalHash(readFileSync(join(state.runFolder, 'runs', 'run_0001', 'plan.md'), 'utf8'));
  const approvedAt = state.fx.deps.toIso(state.fx.deps.now());
  writeSecureFile(
    join(state.runFolder, 'runs', 'run_0001', 'plan.approved'),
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

function plantStaleFreeze(state: RunStateFixture, paths: readonly string[]): void {
  const files = paths.map((path) => ({ path, sha256: STALE_SHA }));
  writeFileSync(recordPath(state), `${JSON.stringify({ files }, null, 2)}\n`);
  state.fx.log.appendEvent({ run_id: 'run-1', type: 'frozen_tests', status: 'ok', payload: { files } });
}

function writeMappedTests(worktree: string): void {
  mkdirSync(join(worktree, 'test'), { recursive: true });
  writeFileSync(join(worktree, 'test', 'a.test.ts'), FIRST_BODY);
  writeFileSync(join(worktree, 'test', 'b.test.ts'), SECOND_BODY);
}

function byStep(state: RunStateFixture, plays: Readonly<Record<string, string>>): { runtime: WorkerRuntime; requests: StepRequest[] } {
  const bound = new Map(Object.entries(plays).map(([id, name]) => [id, state.scenarioRuntime(name)]));
  const fallback = state.scenarioRuntime('fix-ok');
  const review = state.scenarioRuntime('review-approve');
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: fallback.runtime.id,
    capabilities: () => fallback.runtime.capabilities(),
    detectVersion: () => fallback.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      if (['review-1', 'review-2', 'review-3'].includes(request.stepId)) return review.runtime.start(request);
      return (bound.get(request.stepId) ?? fallback).runtime.start(request);
    },
  };
  return { runtime, requests };
}

function prepareGit(state: RunStateFixture): void {
  writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
    git(state.fx.repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
  }
}

async function runTicket(
  state: RunStateFixture,
  plays: Readonly<Record<string, string>>,
): Promise<{ result: CliRun; requests: StepRequest[] }> {
  const { runtime, requests } = byStep(state, plays);
  pointEnvAt(state);
  prepareGit(state);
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
    gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    cost: COST,
  });
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests };
}

async function resumeTicket(
  state: RunStateFixture,
  plays: Readonly<Record<string, string>>,
  gates: ReadonlyArray<{ exitCode: number; output: string; timedOut: boolean }> = [],
): Promise<{ result: CliRun; requests: StepRequest[] }> {
  const { runtime, requests } = byStep(state, plays);
  pointEnvAt(state);
  prepareGit(state);
  const codeHost = createRecordingCodeHost({});
  codeHost.allow('push');
  codeHost.allow('openDraftPr');
  let gateIndex = 0;
  const command = createResumeCommand({
    deps: state.fx.deps,
    runtime,
    cost: COST,
    codeHost,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: () => {
      const next = gates[gateIndex] ?? { exitCode: 0, output: '', timedOut: false };
      gateIndex += 1;
      return Promise.resolve(next);
    },
  });
  const result = await runCapture(['resume', 'FE-123', '--minutes', '+20', '--cap', '+$2', '--json'], {
    cwd: state.fx.repo.path,
    commands: { resume: command },
  });
  return { result, requests };
}

function seedGatingStop(state: RunStateFixture, worktree: string): void {
  const now = state.fx.deps.toIso(state.fx.deps.now());
  for (const step of ['plan', 'build'] as const) {
    state.fx.log.upsertStep({
      run_id: 'run_0001',
      step,
      attempt: 1,
      role: 'builder',
      model: 'gpt-5.3-codex-high',
      status: 'done',
      started_at: now,
      ended_at: now,
    });
  }
  state.fx.log.appendEvent({
    run_id: 'run_0001',
    type: 'worktree_install',
    status: 'ok',
    payload: { path: worktree, exit_code: 0 },
  });
  mkdirSync(join(state.runFolder, 'runs', 'run_0001', 'evidence'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run_0001', 'evidence', 'diff.patch'), 'diff\n');
  mkdirSync(join(worktree, 'src'), { recursive: true });
  writeFileSync(join(worktree, 'src', 'app.ts'), 'export const app = 9;\n');
  state.fx.log.updateRunStatus('run_0001', 'gating');
  transition(state.context, 'run_0001', 'budget');
}

describe('frozen tests stay bound to one run', () => {
  test('a later manual-only run ignores a leftover freeze when factory run verifies', async () => {
    const { state } = laterRun();
    writePlan(state, MANUAL_PLAN, MANUAL_PACK);
    approveLaterRun(state);
    plantStaleFreeze(state, ['src/new-file.ts']);

    await runTicket(state, { build: 'build-edit' });

    const rows = state.rows(
      "SELECT item, ok, note FROM check_rows WHERE gate = 'plan_conformance' AND item = 'src/new-file.ts' ORDER BY id",
    );
    expect(rows[0]).toEqual({ item: 'src/new-file.ts', ok: 0, note: 'outside allowed_paths' });
    expect(
      state.rows("SELECT item, ok, note FROM check_rows WHERE gate = 'ac_check' ORDER BY id").map((row) => ({
        item: String(row.item),
        ok: Number(row.ok) === 1,
        note: row.note === null ? null : String(row.note),
      })),
    ).toContainEqual({ item: 'ac-1', ok: true, note: 'manual check' });
    expect(state.rows("SELECT id FROM events WHERE run_id = 'run_0001' AND type = 'frozen_tests'")).toEqual([]);
  });

  test('a later manual-only resume from gating does not protect a leftover frozen path', async () => {
    const { state, worktree } = laterRun({ cap_usd_effective: 5 });
    writePlan(
      state,
      MANUAL_PLAN.replace('  - src/app.ts\n', '  - src/app.ts\n  - src/new-file.ts\n'),
      MANUAL_PACK,
    );
    approveLaterRun(state);
    plantStaleFreeze(state, ['src/app.ts']);
    seedGatingStop(state, worktree);

    const { result } = await resumeTicket(
      state,
      { 'fix-1': 'fix-touch' },
      [{ exitCode: 1, output: 'lint failed', timedOut: false }],
    );

    expect(result.exitCode, result.stderr).toBe(0);
    expect(String(state.rows("SELECT status FROM runs WHERE run_id = 'run_0001'")[0]?.status)).toBe('passed');
    expect(readFileSync(join(worktree, 'src', 'app.ts'), 'utf8')).toBe('export const app = 3;\n');
    expect(state.rows("SELECT id FROM events WHERE run_id = 'run_0001' AND type = 'frozen_tests'")).toEqual([]);
  });

  test('freeze writes this run hashes over a leftover record', async () => {
    const { state, run, worktree } = laterRun();
    writePlan(state, TEST_PLAN, TEST_PACK);
    plantStaleFreeze(state, ['test/a.test.ts', 'test/b.test.ts']);
    writeMappedTests(worktree);

    const frozen = openFrozenTests(run);
    expect(frozen.paths()).toEqual([]);
    expect(frozen.hashes()).toEqual([]);
    expect(frozen.freeze(worktree, AC_CHECKS)).toEqual(['test/a.test.ts', 'test/b.test.ts']);

    expect(JSON.parse(readFileSync(recordPath(state, 'run_0001'), 'utf8'))).toEqual({
      files: [
        { path: 'test/a.test.ts', sha256: FIRST_SHA },
        { path: 'test/b.test.ts', sha256: SECOND_SHA },
      ],
    });
    expect(sha256(FIRST_BODY)).toBe(FIRST_SHA);
    expect(sha256(SECOND_BODY)).toBe(SECOND_SHA);
    const events = state.rows("SELECT run_id, payload_json FROM events WHERE type = 'frozen_tests' ORDER BY id");
    expect(events.map((row) => String(row.run_id))).toEqual(['run-1', 'run_0001']);
    expect(JSON.parse(String(events[1]?.payload_json))).toEqual({
      files: [
        { path: 'test/a.test.ts', sha256: FIRST_SHA },
        { path: 'test/b.test.ts', sha256: SECOND_SHA },
      ],
    });
    expect(frozen.hashes()).toEqual([
      { path: 'test/a.test.ts', sha256: FIRST_SHA },
      { path: 'test/b.test.ts', sha256: SECOND_SHA },
    ]);
  });

  test('resume reads this run frozen record and a corrupt file is frozen_record_invalid', async () => {
    const { state, run, worktree } = laterRun({ cap_usd_effective: 5 });
    writePlan(state, TEST_PLAN, TEST_PACK);
    approveLaterRun(state);
    writeMappedTests(worktree);
    const frozen = openFrozenTests(run);
    frozen.freeze(worktree, AC_CHECKS);
    appendFileSync(join(worktree, 'test', 'a.test.ts'), '// edited after freeze\n');

    expect(frozen.paths()).toEqual(['test/a.test.ts', 'test/b.test.ts']);
    expect(frozen.hashes()).toEqual([
      { path: 'test/a.test.ts', sha256: FIRST_SHA },
      { path: 'test/b.test.ts', sha256: SECOND_SHA },
    ]);

    writeFileSync(recordPath(state, 'run_0001'), 'not json');
    expect(() => frozen.paths()).toThrowError(
      expect.objectContaining({
        code: 'frozen_record_invalid',
        message: RECORD_INVALID,
        where: 'frozen-tests.json',
        next: 'The record is not valid. Inspect the run folder.',
        nextCommand: STATUS,
      }),
    );
    expect(() => frozen.hashes()).toThrowError(expect.objectContaining({ code: 'frozen_record_invalid' }));

    const now = state.fx.deps.toIso(state.fx.deps.now());
    state.fx.log.upsertStep({
      run_id: 'run_0001',
      step: 'write_tests',
      attempt: 1,
      role: 'builder',
      model: 'gpt-5.3-codex-high',
      status: 'done',
      started_at: now,
      ended_at: now,
    });
    state.fx.log.appendEvent({
      run_id: 'run_0001',
      type: 'worktree_install',
      status: 'ok',
      payload: { path: worktree, exit_code: 0 },
    });
    state.fx.log.updateRunStatus('run_0001', 'building');
    transition(state.context, 'run_0001', 'timeout');

    const { result } = await resumeTicket(state, { build: 'build-edit' });
    expect(result.exitCode, result.stderr).toBe(2);
    expect(parseEnvelope(result).errors[0]).toMatchObject({
      code: 'frozen_record_invalid',
      message: RECORD_INVALID,
      where: 'frozen-tests.json',
    });
    expect(parseEnvelope(result).next_command).toBe(STATUS);
  });
});
