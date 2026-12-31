import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import type { RunInput } from '../../src/event-log/open.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';

const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\n  - src/app.ts\n  - src/new-file.ts\n  - src/wide.txt\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\n  - ac: 2\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
const PACK = '{"criteria":[{"ac":1,"text":"Example criteria"}],"protected_globs":[]}\n';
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
const OPENED = 'Opened draft PR #1 for FE-123 (run run-1) on factory/FE-123-run-1: https://example.invalid/example.invalid/example-org/example-frontend/pull/1.';
const REVIEW_STEPS = ['review-1', 'review-2', 'review-3'];
const EVIDENCE_NEXT =
  'evidence/diff.patch was not saved. The worktree keeps what the builder changed. Fix the cause, then run factory resume FE-123.';
const EVIDENCE_PREFIX = 'The diff of FE-123 could not be saved:';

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
function arrange(opts: { run?: Partial<RunInput>; repoAppend?: string } = {}): RunStateFixture {
  const state = runStateFixture(opts.run === undefined ? {} : { run: opts.run });
  pointEnvAt(state);
  readyRepo(state);
  if (opts.repoAppend !== undefined) appendFileSync(repoYaml(state), opts.repoAppend);
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN_BODY);
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
  writeFileSync(
    join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
    `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
  );
  injectApproval(state);
  createWorktree(state.fx.options());
  state.arrange('awaiting_approval');
  return state;
}

/** `factory run FE-123` playing `scenario`. `order` collects 'install' and 'build' in the order they happen. */
async function build(state: RunStateFixture, scenario: string, opts: { installExitCode?: number } = {}) {
  const order: string[] = [];
  const installs: Array<{ command: string; cwd: string }> = [];
  const worker = state.scenarioRuntime(scenario, () => {
    order.push('build');
  });
  const reviewer = state.scenarioRuntime('review-approve');
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: worker.runtime.id,
    capabilities: () => worker.runtime.capabilities(),
    detectVersion: () => worker.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      return (REVIEW_STEPS.includes(request.stepId) ? reviewer : worker).runtime.start(request);
    },
  };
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
    source: createRecordingTicketSource({ tickets: { 'FE-123': STORED_TICKET } }),
    runtime: () => runtime,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: (installCommand, options) => {
      installs.push({ command: installCommand, cwd: options.cwd });
      order.push('install');
      return Promise.resolve({ exitCode: opts.installExitCode ?? 0 });
    },
    gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    cost: COST,
  });
  pointEnvAt(state);
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests, installs, order };
}

function expectStop(result: CliRun, expected: { exit: number; code: string; message: string; nextCommand?: string }): void {
  expect(result.exitCode, result.stderr).toBe(expected.exit);
  const envelope = parseEnvelope(result);
  expect(envelope.errors[0]).toMatchObject({ code: expected.code, message: expected.message });
  if (expected.nextCommand !== undefined) expect(envelope.next_command).toBe(expected.nextCommand);
}

function expectOpened(result: CliRun): void {
  expect(result.exitCode, result.stderr).toBe(0);
  const envelope = parseEnvelope(result);
  expect(envelope.ok).toBe(true);
  expect(envelope.message).toBe(OPENED);
  expect(envelope.errors).toEqual([]);
  expect(envelope.next_command).toBeNull();
}

const diffPath = (state: RunStateFixture): string => join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch');

function expectEvidenceFailure(result: CliRun): void {
  expect(result.exitCode, result.stderr).toBe(1);
  const envelope = parseEnvelope(result);
  expect(envelope.errors[0]).toMatchObject({
    code: 'evidence_diff_failed',
    where: 'evidence/diff.patch',
    next: EVIDENCE_NEXT,
  });
  expect(envelope.errors[0]?.message.startsWith(EVIDENCE_PREFIX)).toBe(true);
  expect(envelope.next_command).toBe('factory status FE-123');
}

function expectStoppedForEvidence(state: RunStateFixture): void {
  expect(state.status()).toBe('needs_human');
  expect(existsSync(state.worktree)).toBe(true);
  expect(
    state.rows("SELECT payload_json FROM events WHERE type = 'run_stop' ORDER BY id").map((row) => JSON.parse(String(row.payload_json))),
  ).toEqual([{ next: EVIDENCE_NEXT }]);
  expect(state.rows("SELECT status FROM events WHERE status IN ('gating', 'verifying', 'reviewing', 'opening_pr', 'passed')")).toEqual([]);
}

describe('factory run build stage', () => {
  test('factory run installs once and starts the builder', async () => {
    const state = arrange();

    const { requests, installs, order } = await build(state, 'build-edit');

    expect(installs).toEqual([{ command: 'make install-deps', cwd: state.worktree }]);
    expect(state.rows("SELECT status, payload_json FROM events WHERE type = 'worktree_install' ORDER BY id")).toMatchObject([
      { status: 'ok', payload_json: expect.stringContaining('"exit_code":0') },
    ]);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.stepId).toBe('review-1');
    expect(requests[0]).toMatchObject({
      role: 'builder',
      stepId: 'build',
      model: 'gpt-5.3-codex-high',
      cwd: state.worktree,
    });
    expect(requests[0]?.prompt).toContain('Change only allowed paths, write no plan.md in the worktree.');
    expect(requests[0]?.prompt).toContain('src/todos.ts');
    expect(order).toEqual(['install', 'build']);
  });

  test('it builds beside a run of the repo that holds other files, and saves the paths of its plan', async () => {
    const state = arrange();
    state.fx.addBuilding('run-2', 'FE-2', ['src/list/**']);

    const { result } = await build(state, 'build-edit');

    expectOpened(result);
    expect(state.rows("SELECT payload_json FROM events WHERE run_id = 'run-1' AND type = 'paths_claimed'")).toEqual([
      { payload_json: '{"allowed_paths":["src/todos.ts","src/app.ts","src/new-file.ts","src/wide.txt"]}' },
    ]);
  });

  test('it is refused before the install while a run of the repo holds one of its files', async () => {
    const state = arrange();
    state.fx.addBuilding('run-2', 'FE-2', ['src/app.ts']);

    const { result, order } = await build(state, 'build-edit');

    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result).errors[0]).toMatchObject({ code: 'worktree_overlap', where: 'run-2' });
    expect(order).toEqual([]);
    expect(state.status()).toBe('awaiting_approval');
  });

  test('a missing context pack is refused as pack_missing before the install', async () => {
    const state = arrange();
    rmSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'));

    const { result, order } = await build(state, 'build-edit');

    expectStop(result, {
      exit: 2,
      code: 'pack_missing',
      message: 'Run run-1 has no readable context pack, so the plan cannot be checked.',
      nextCommand: 'factory plan FE-123',
    });
    expect(order).toEqual([]);
  });

  test('an approved plan with two parts is refused before the install (FAC-328)', async () => {
    const state = arrange();
    const part = (ac: number) => `  - title: Part ${ac}\n    goal: Do it.\n    allowed_paths: [src/app.ts]\n    criteria: [${ac}]\n`;
    const run = join(state.runFolder, 'runs', 'run-1');
    writeFileSync(join(run, 'plan.md'), PLAN_BODY.replace('open_questions: []\n', `parts:\n${part(1)}${part(2)}`));
    writeFileSync(join(run, 'context', 'pack.json'), PACK.replace('}]', '},{"ac":2,"text":"Another"}]'));
    injectApproval(state);

    const { result, order } = await build(state, 'build-edit');

    expectStop(result, {
      exit: 2,
      code: 'plan_parts_unsupported',
      message: 'The plan of run run-1 has 2 parts, and factory builds a plan with one part only. Nothing was built.',
      nextCommand: 'factory revise FE-123',
    });
    expect(order).toEqual([]);
    expect(state.status()).toBe('awaiting_approval');
  });

  test('a path protected after approval ends the run as breach', async () => {
    const state = arrange({ repoAppend: 'protected_globs:\n  - README.md\n' });

    const { result, requests } = await build(state, 'scope-builder');

    expectStop(result, {
      exit: 3,
      code: 'build_breach',
      message: 'The build step for FE-123 stopped as breach. It changed README.md.',
      nextCommand: 'factory status FE-123',
    });
    expect(state.status()).toBe('breach');
    expect(requests).toHaveLength(1);
    const rows = state.rows('SELECT item, ok FROM check_rows ORDER BY id').map((row) => ({
      item: String(row.item),
      ok: Number(row.ok) === 1,
    }));
    expect(rows).toContainEqual({ item: 'README.md', ok: false });
    expect(existsSync(diffPath(state))).toBe(false);
  });

  test('a builder over the dollar cap stops budget and keeps the worktree', async () => {
    const state = arrange({ run: { cap_usd_effective: 5 } });

    const { result } = await build(state, 'build-over-cap');

    expectStop(result, {
      exit: 1,
      code: 'build_stopped',
      message: 'The build step for FE-123 stopped as budget.',
      nextCommand: 'factory status FE-123',
    });
    expect(state.status()).toBe('budget');
    expect(existsSync(state.worktree)).toBe(true);
  });

  test('a clean build writes the diff and opens the draft pull request', async () => {
    const state = arrange();

    const { result } = await build(state, 'build-edit');

    expectOpened(result);
    expect(state.status()).toBe('passed');
    const diff = readFileSync(diffPath(state), 'utf8');
    expect(diff).toContain('src/app.ts');
    // The untracked file is in the patch: it is not in the worktree commit.
    expect(diff).toContain('src/new-file.ts');
    expect(diff.endsWith('\n')).toBe(true);
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'run_stop' ORDER BY id").map((row) => JSON.parse(String(row.payload_json)))).toEqual([]);
  });

  test('a failed install stays awaiting_approval and does not start the builder', async () => {
    const state = arrange();

    const { result, requests } = await build(state, 'build-edit', { installExitCode: 1 });

    expectStop(result, {
      exit: 2,
      code: 'worktree_install_failed',
      message: 'The install command exited with code 1.',
    });
    expect(state.status()).toBe('awaiting_approval');
    expect(requests).toHaveLength(0);
  });

  test('install uses the install string from the config', async () => {
    const state = arrange();
    writeFileSync(repoYaml(state), readFileSync(repoYaml(state), 'utf8').replace('make install-deps', 'make other'));

    const { installs } = await build(state, 'build-edit');

    expect(installs).toEqual([{ command: 'make other', cwd: state.worktree }]);
  });

  test('a directory at evidence/diff.patch stops needs_human', async () => {
    const state = arrange();
    mkdirSync(diffPath(state), { recursive: true });

    const { result, requests } = await build(state, 'build-edit');

    expectEvidenceFailure(result);
    expectStoppedForEvidence(state);
    expect(requests).toHaveLength(1);
  });

  test('a base commit the repo does not know stops needs_human', async () => {
    const state = arrange({ run: { base_commit: '0000000000000000000000000000000000000000' } });

    const { result, requests } = await build(state, 'build-edit');

    expectEvidenceFailure(result);
    expectStoppedForEvidence(state);
    expect(requests).toHaveLength(1);
  });

  test('factory run again after a failed diff is run_active and does not build', async () => {
    const state = arrange();
    mkdirSync(diffPath(state), { recursive: true });
    await build(state, 'build-edit');

    const { result, requests } = await build(state, 'build-edit');

    expectStop(result, {
      exit: 2,
      code: 'run_active',
      message: 'Run run-1 of FE-123 is needs_human. Resume it with factory resume FE-123.',
      nextCommand: 'factory resume FE-123',
    });
    expect(requests).toHaveLength(0);
    expect(state.status()).toBe('needs_human');
  });

  test('a clean build writes a diff larger than 1 MiB', async () => {
    const state = arrange();
    const line = `${'a'.repeat(63)}\n`;
    writeFileSync(join(state.worktree, 'src', 'wide.txt'), line.repeat(24576));

    const { result } = await build(state, 'build-edit');

    expectOpened(result);
    expect(state.status()).toBe('passed');
    const diff = readFileSync(diffPath(state), 'utf8');
    expect(diff.length).toBeGreaterThan(1572864);
    expect(diff.endsWith('\n')).toBe(true);
  });

  test('a protected build edit records run_stop factory run FE-123 after run_status and writes the report', async () => {
    const state = arrange({ repoAppend: 'protected_globs:\n  - README.md\n' });

    const { result } = await build(state, 'scope-builder');

    expectStop(result, {
      exit: 3,
      code: 'build_breach',
      message: 'The build step for FE-123 stopped as breach. It changed README.md.',
      nextCommand: 'factory status FE-123',
    });
    const stops = state.rows("SELECT id, status, payload_json FROM events WHERE type = 'run_stop' ORDER BY id");
    expect(stops.map((row) => JSON.parse(String(row.payload_json)))).toEqual([{ next: 'factory run FE-123' }]);
    expect(String(stops[0]?.status)).toBe('breach');
    const changes = state.rows("SELECT id, payload_json FROM events WHERE type = 'run_status' ORDER BY id");
    const last = changes[changes.length - 1];
    expect(JSON.parse(String(last?.payload_json))).toEqual({ from: 'building', to: 'breach' });
    expect(Number(last?.id)).toBeLessThan(Number(stops[0]?.id));
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).toContain('## Next action\n\nfactory run FE-123\n');
  });

  test('a builder over the dollar cap keeps the single cap run_stop', async () => {
    const state = arrange({ run: { cap_usd_effective: 5 } });

    await build(state, 'build-over-cap');

    const stops = state.rows("SELECT payload_json FROM events WHERE type = 'run_stop' ORDER BY id").map((row) => JSON.parse(String(row.payload_json)) as { next: string; spentUsd?: number });
    expect(stops).toHaveLength(1);
    expect(stops[0]?.next.startsWith('The run spent ')).toBe(true);
    expect(stops[0]?.next).not.toBe('factory resume FE-123');
    expect(typeof stops[0]?.spentUsd).toBe('number');
    expect(stops[0]?.spentUsd ?? 0).toBeGreaterThanOrEqual(5);
  });
});
