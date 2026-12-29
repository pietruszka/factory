import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createCleanCommand } from '../../src/cli/clean.js';
import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createRecordingCodeHost, type RecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { approvalHash } from '../../src/run-folder/progress.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';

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
const ORIGIN = 'https://example.invalid/example-org/example-frontend.git';
const SLUG = 'example.invalid/example-org/example-frontend';
const BRANCH = 'factory/FE-123-run-1';
const PR_URL = 'https://example.invalid/example.invalid/example-org/example-frontend/pull/1';
const OPENED = 'Opened draft PR #1 for FE-123 (run run-1) on factory/FE-123-run-1: https://example.invalid/example.invalid/example-org/example-frontend/pull/1.';
const TITLE = 'FE-123: Example summary';
const STATUS = 'factory status FE-123';
const STATUS_PASSED_PAIR = { from: 'opening_pr', to: 'passed' };

const BODY = [
  '# FE-123',
  '',
  'Example plan.',
  '',
  '## Acceptance criteria',
  '',
  '| ac | check | verifier | review | explorer |',
  '| --- | --- | --- | --- | --- |',
  '| 1 | checked by hand | met | met | skipped |',
  '',
  '## Gates',
  '',
  '| gate | item | ok | note |',
  '| --- | --- | --- | --- |',
  '| lint | gates.lint | true | exit 0 |',
  '| typecheck | gates.typecheck | true | exit 0 |',
  '| test | gates.test | true | exit 0 |',
  '',
  '## Explorer',
  '',
  'Skipped: The repo config has no ui block.',
  '',
  '## Review',
  '',
  'Verdict: approve',
  'Outcome: approve',
  'Problems: none',
  '',
  '## Report',
  '',
  'report.md',
  '',
].join('\n');

type Write = 'push' | 'openDraftPr';

interface ScriptedRun {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
}

interface GateRunOptions {
  cwd: string;
  timeoutMs: number;
}

interface GateCall {
  command: string;
  cwd: string;
  timeoutMs: number;
}

interface ScriptedGates {
  runner: (command: string, options: GateRunOptions) => Promise<ScriptedRun>;
  calls: GateCall[];
}

interface StepMap {
  build: string;
  review1?: string;
  review2?: string;
  review3?: string;
  fix1?: string;
  fix2?: string;
  gateFix1?: string;
  gateFix2?: string;
  verifyFix1?: string;
  verifyFix2?: string;
}

interface ByStep {
  runtime: WorkerRuntime;
  requests: StepRequest[];
}

interface ArrangeOptions {
  plan: string;
  repoAppend?: string;
}

interface RunExtras {
  gates?: ReadonlyMap<string, readonly ScriptedRun[]>;
  host?: RecordingCodeHost;
}

interface RunOutcome {
  result: CliRun;
  requests: StepRequest[];
  calls: GateCall[];
  host: RecordingCodeHost;
}

interface StopExpect {
  exit: number;
  code: string;
  message: string;
  nextCommand: string | null;
}

const PASS: ScriptedRun = { exitCode: 0, output: '', timedOut: false };
const FAIL: ScriptedRun = { exitCode: 1, output: '', timedOut: false };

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

/** A plan with one manual check for criterion 1 and the given path lists. */
function manualPlan(allowed: readonly string[], deny: readonly string[] = []): string {
  const list = (key: string, items: readonly string[]): string =>
    items.length === 0 ? `${key}: []\n` : `${key}:\n${items.map((item) => `  - ${item}\n`).join('')}`;
  return `---\n${list('allowed_paths', allowed)}${list('deny_paths', deny)}ac_checks:\n  - ac: 1\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n`;
}

const CLEAN_PLAN = manualPlan(['src/app.ts', 'src/new-file.ts']);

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
function arrange(opts: ArrangeOptions): RunStateFixture {
  const state = runStateFixture();
  pointEnvAt(state);
  readyRepo(state);
  if (opts.repoAppend !== undefined) appendFileSync(repoYaml(state), opts.repoAppend);
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), opts.plan);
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

/** A gate runner that records every call and returns the next scripted run of that command, or `PASS` once the queue is spent. */
function scriptedGates(gates: ReadonlyMap<string, readonly ScriptedRun[]>): ScriptedGates {
  const calls: GateCall[] = [];
  const seen = new Map<string, number>();
  const runner = (command: string, options: GateRunOptions): Promise<ScriptedRun> => {
    calls.push({ command, cwd: options.cwd, timeoutMs: options.timeoutMs });
    const index = seen.get(command) ?? 0;
    seen.set(command, index + 1);
    return Promise.resolve(gates.get(command)?.[index] ?? PASS);
  };
  return { runner, calls };
}

/**
 * One runtime that plays `build`, then `review-1` to `review-3` (default `review-approve`), `review-fix-1` and
 * `review-fix-2`, `fix-1` and `fix-2`, `verify-fix-1` and `verify-fix-2` (default `fix-ok`) from their own scenarios.
 * Any other step id plays the build scenario. `requests` is every start, in order.
 */
function byStep(state: RunStateFixture, steps: StepMap): ByStep {
  const build = state.scenarioRuntime(steps.build);
  const plays = new Map([
    ['review-1', state.scenarioRuntime(steps.review1 ?? 'review-approve')],
    ['review-2', state.scenarioRuntime(steps.review2 ?? 'review-approve')],
    ['review-3', state.scenarioRuntime(steps.review3 ?? 'review-approve')],
    ['review-fix-1', state.scenarioRuntime(steps.fix1 ?? 'fix-ok')],
    ['review-fix-2', state.scenarioRuntime(steps.fix2 ?? 'fix-ok')],
    ['fix-1', state.scenarioRuntime(steps.gateFix1 ?? 'fix-ok')],
    ['fix-2', state.scenarioRuntime(steps.gateFix2 ?? 'fix-ok')],
    ['verify-fix-1', state.scenarioRuntime(steps.verifyFix1 ?? 'fix-ok')],
    ['verify-fix-2', state.scenarioRuntime(steps.verifyFix2 ?? 'fix-ok')],
  ]);
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: build.runtime.id,
    capabilities: () => build.runtime.capabilities(),
    detectVersion: () => build.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      return (plays.get(request.stepId) ?? build).runtime.start(request);
    },
  };
  return { runtime, requests };
}

/**
 * `factory run FE-123` with a passing install, playing `steps`, and a recording code host that allows `allow`.
 * The throwaway HOME gets a `.gitconfig` identity, and the checkout gets a fake origin when it has none.
 * Pass `extras.host` to run again against the same host.
 */
async function run(
  state: RunStateFixture,
  steps: StepMap,
  allow: readonly Write[],
  extras: RunExtras = {},
): Promise<RunOutcome> {
  const { runtime, requests } = byStep(state, steps);
  const { runner, calls } = scriptedGates(extras.gates ?? new Map());
  pointEnvAt(state);
  writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
    git(state.fx.repo.path, 'remote', 'add', 'origin', ORIGIN);
  }
  const host = extras.host ?? createRecordingCodeHost({});
  for (const method of allow) host.allow(method);
  const command = createRunCommand({
    deps: state.fx.deps,
    source: createRecordingTicketSource({ tickets: { 'FE-123': STORED_TICKET } }),
    runtime: () => runtime,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: runner,
    cost: COST,
    codeHost: host,
  });
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests, calls, host };
}

function expectStop(result: CliRun, expected: StopExpect): void {
  expect(result.exitCode, result.stderr).toBe(expected.exit);
  const envelope = parseEnvelope(result);
  expect(envelope.errors[0]).toMatchObject({ code: expected.code, message: expected.message });
  expect(envelope.next_command).toBe(expected.nextCommand);
}

function expectOpened(result: CliRun): void {
  expect(result.exitCode, result.stderr).toBe(0);
  const envelope = parseEnvelope(result);
  expect(envelope.ok).toBe(true);
  expect(envelope.message).toBe(OPENED);
  expect(envelope.errors).toEqual([]);
  expect(envelope.next_command).toBeNull();
}

const methods = (host: RecordingCodeHost): string[] => host.calls.map((call) => call.method);
const argsOf = (host: RecordingCodeHost, method: string): unknown => host.calls.find((call) => call.method === method)?.args;
const payloads = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((event) => JSON.parse(String(event.payload_json)));
const payloadStrings = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((event) => event.payload_json);
const runReport = (state: RunStateFixture): string => readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8');

describe('factory run opens a draft pull request', () => {
  test('a green run pushes once and opens one draft', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    expectOpened(result);
    expect(methods(host)).toEqual(['push', 'openDraftPr']);
  });

  test('the push branch is factory/FE-123-run-1 and the base branch is not pushed', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    expect(argsOf(host, 'push')).toEqual({ repo: SLUG, branch: BRANCH, worktree: state.worktree, remote: ORIGIN });
    expect(BRANCH).not.toBe('main');
    expect(git(state.fx.repo.path, 'rev-parse', 'HEAD')).toBe(state.fx.repo.headCommit);
    expect(git(state.fx.repo.path, 'branch', '--list', BRANCH)).toBe('');
    expect(git(state.worktree, 'log', '-1', '--format=%s')).toBe('feat(FE-123): Example summary');
  });

  test('the draft title and body are built from the run', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    expect(argsOf(host, 'openDraftPr')).toEqual({ repo: SLUG, branch: BRANCH, base: 'main', title: TITLE, body: BODY });
  });

  test('a draft_pr event is stored and the run is passed', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    expect(state.status()).toBe('passed');
    expect(runReport(state)).toContain('\nmockup-vs-UI: skipped, no approved mockup\n');
    expect(payloadStrings(state, 'draft_pr')).toEqual([`{"number":1,"url":"${PR_URL}"}`]);
    expect(payloads(state, 'run_status').slice(-2)).toEqual([{ from: 'reviewing', to: 'opening_pr' }, STATUS_PASSED_PAIR]);
    expect(payloads(state, 'run_stop')).toEqual([]);
    expect(parseEnvelope(result).data).toEqual({
      run_id: 'run-1',
      ticket: 'FE-123',
      status: 'passed',
      number: 1,
      url: PR_URL,
      branch: BRANCH,
    });
  });

  test('a failing gate makes no write call', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr'], {
      gates: new Map([['npm test', [FAIL, FAIL, FAIL]]]),
    });

    expectStop(result, { exit: 1, code: 'gates_failed', message: 'Gates for FE-123 failed on gates.test: exit 1.', nextCommand: STATUS });
    expect(host.calls).toEqual([]);
  });

  test('a failing verifier makes no write call', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });

    const { result, host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: 'Verifiers for FE-123 failed on plan_conformance: src/new-file.ts: outside allowed_paths.',
      nextCommand: STATUS,
    });
    expect(host.calls).toEqual([]);
  });

  test('a failing review makes no write call', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, host } = await run(state, { build: 'build-edit', review1: 'review-changes', review2: 'review-changes', review3: 'review-changes' }, [
      'push',
      'openDraftPr',
    ]);

    expectStop(result, {
      exit: 1,
      code: 'review_failed',
      message: 'Review of FE-123 needs a human: 1 blocking finding.',
      nextCommand: STATUS,
    });
    expect(host.calls).toEqual([]);
  });

  test('a failed open stops needs_human and records no draft_pr', async () => {
    const state = arrange({ plan: CLEAN_PLAN });
    const message =
      'Opened nothing for FE-123: push of factory/FE-123-run-1 succeeded, then open failed (write_not_allowed): The test fake refused openDraftPr: it is not on the allow-list.';

    const { result, host } = await run(state, { build: 'build-edit' }, ['push']);

    expectStop(result, { exit: 1, code: 'pr_open_failed', message, nextCommand: STATUS });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'CodeHost.openDraftPr' });
    expect(state.status()).toBe('needs_human');
    expect(payloads(state, 'run_stop')).toEqual([{ next: `${message} Fix the cause, then run factory resume FE-123.` }]);
    expect(payloadStrings(state, 'draft_pr')).toEqual([]);
    expect(methods(host)).toEqual(['push', 'openDraftPr']);
    const report = runReport(state);
    expect(report).toContain('## Next action');
    expect(report).toContain(message);
  });

  test('a token-shaped literal in the plan paragraph is redacted in the body', async () => {
    const state = arrange({ plan: CLEAN_PLAN.replace('Example plan.', 'Example plan. ghp_examplesecret') });

    const { host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    expect(argsOf(host, 'openDraftPr')).toEqual({
      repo: SLUG,
      branch: BRANCH,
      base: 'main',
      title: TITLE,
      body: BODY.replace('Example plan.', 'Example plan. [REDACTED]'),
    });
    expect(JSON.stringify(argsOf(host, 'openDraftPr'))).not.toContain('ghp_examplesecret');
  });

  test('an empty allow-list stops on push with no draft_pr', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, host } = await run(state, { build: 'build-edit' }, []);

    expectStop(result, {
      exit: 1,
      code: 'pr_push_failed',
      message: 'Push of factory/FE-123-run-1 for FE-123 failed (write_not_allowed): The test fake refused push: it is not on the allow-list.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'CodeHost.push' });
    expect(state.status()).toBe('needs_human');
    expect(payloadStrings(state, 'draft_pr')).toEqual([]);
    expect(methods(host)).toEqual(['push']);
  });

  test('factory run again on a passed run names the draft PR', async () => {
    const state = arrange({ plan: CLEAN_PLAN });
    const first = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    const { result, host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr'], { host: first.host });

    expectStop(result, {
      exit: 2,
      code: 'run_passed',
      message: `Run run-1 of FE-123 already passed. Draft PR #1 ${PR_URL}.`,
      nextCommand: null,
    });
    expect(methods(host)).toEqual(['push', 'openDraftPr']);
  });

  test('factory clean reads the draft_pr number', async () => {
    const state = arrange({ plan: CLEAN_PLAN });
    const { host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    await runCapture(['clean', '--json'], {
      cwd: state.fx.repo.path,
      commands: { clean: createCleanCommand({ deps: state.fx.deps, codeHost: host }) },
    });

    expect(host.calls.at(-1)).toEqual({ method: 'fetchPullRequest', args: { repo: SLUG, number: 1 } });
  });

  test('a body that cannot be built stops pr_open_failed after the push', async () => {
    const state = arrange({ plan: CLEAN_PLAN });
    const host = createRecordingCodeHost({});
    // The plan is read to build the body, which happens after the push: remove it once the push is recorded.
    const wrapped: RecordingCodeHost = {
      ...host,
      push: async (input) => {
        await host.push(input);
        rmSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'));
      },
    };

    const { result } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr'], { host: wrapped });

    expect(result.exitCode, result.stderr).toBe(1);
    expect(parseEnvelope(result).errors[0]).toMatchObject({ code: 'pr_open_failed', where: 'CodeHost.openDraftPr' });
    expect(methods(host)).toEqual(['push']);
    expect(state.status()).toBe('needs_human');
    expect(payloads(state, 'run_stop')).toHaveLength(1);
    expect(payloadStrings(state, 'draft_pr')).toEqual([]);
  });

  test('a standalone worktree is pushed to the checkout origin', async () => {
    const state = arrange({ plan: CLEAN_PLAN, repoAppend: 'worktree:\n  mode: standalone\n' });

    const { host } = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);

    expect(argsOf(host, 'push')).toMatchObject({ remote: ORIGIN });
    expect(argsOf(host, 'push')).not.toMatchObject({ remote: state.fx.repo.path });
  });

  test('two runs of FE-123 each open a draft on their own branch', async () => {
    const state = arrange({ plan: CLEAN_PLAN });
    const first = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr']);
    state.fx.addRun({
      run_id: 'run-22222222',
      ticket: 'FE-123',
      status: 'awaiting_approval',
      base_commit: state.fx.repo.baseCommit,
    });
    const plan = readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), 'utf8');
    mkdirSync(join(state.runFolder, 'runs', 'run-22222222', 'context'), { recursive: true });
    writeFileSync(join(state.runFolder, 'runs', 'run-22222222', 'plan.md'), plan);
    writeFileSync(
      join(state.runFolder, 'runs', 'run-22222222', 'context', 'pack.json'),
      readFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json')),
    );
    writeFileSync(
      join(state.runFolder, 'runs', 'run-22222222', 'ticket.json'),
      readFileSync(join(state.runFolder, 'runs', 'run-1', 'ticket.json')),
    );
    writeFileSync(
      join(state.runFolder, 'runs', 'run-22222222', 'plan.approved'),
      readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved')),
    );
    state.fx.log.appendApproval({
      run_id: 'run-22222222',
      plan_hash: approvalHash(plan),
      approver: 'example-approver',
      client: 'test',
      approved_at: state.fx.deps.toIso(state.fx.deps.now()),
    });
    // The second run has its own worktree. The extra commit is the diff that run pushes.
    const secondTree = createWorktree(
      state.fx.options({ runId: 'run-22222222', baseCommit: state.fx.repo.baseCommit }),
    ).path;
    mkdirSync(join(secondTree, 'src'), { recursive: true });
    writeFileSync(join(secondTree, 'src', 'app.ts'), 'export const app = 3;\n');
    git(secondTree, 'add', 'src/app.ts');
    git(secondTree, 'commit', '-m', 'example edit');

    const second = await run(state, { build: 'build-edit' }, ['push', 'openDraftPr'], { host: first.host });

    expect(second.result.exitCode, second.result.stderr).toBe(0);
    expect(second.host.calls[0]?.args).toEqual({ repo: SLUG, branch: 'factory/FE-123-run-1', worktree: state.worktree, remote: ORIGIN });
    expect(second.host.calls[1]?.args).toMatchObject({ branch: 'factory/FE-123-run-1', title: 'FE-123: Example summary' });
    expect(second.host.calls[2]?.args).toEqual({
      repo: SLUG,
      branch: 'factory/FE-123-run-22222222',
      worktree: secondTree,
      remote: ORIGIN,
    });
    expect(second.host.calls[3]?.args).toMatchObject({ branch: 'factory/FE-123-run-22222222', title: 'FE-123: Example summary' });
    const branches = [second.host.calls[0]?.args, second.host.calls[2]?.args].map((args) =>
      typeof args === 'object' && args !== null && 'branch' in args ? args.branch : undefined,
    );
    expect(branches).toEqual(['factory/FE-123-run-1', 'factory/FE-123-run-22222222']);
  });
});
