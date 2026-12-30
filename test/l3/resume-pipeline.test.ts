import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createApproveCommand } from '../../src/cli/approve.js';
import { createResumeCommand } from '../../src/cli/resume.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { transition } from '../../src/run-state/transition.js';
import { plantReport, writePlantedReport } from '../support/junit-report.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { capOf, pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';

const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\n  - src/app.ts\n  - src/new-file.ts\n  - src/wide.txt\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\n  - ac: 2\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
const TEST_PLAN = PLAN_BODY.replace(
  '  - ac: 1\n    manual: "checked by hand"\n  - ac: 2\n    manual: "checked by hand"',
  '  - ac: 1\n    test: "test/todos.test.ts::adds a todo"',
);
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
const TEST_BYTES = 'export const value = 1;\n';
const FROZEN_HASH = createHash('sha256').update(TEST_BYTES).digest('hex');
const COST = { rateTable: {}, minutes: 30, expectedUsage: [] };
const OPENED =
  'Opened draft PR #1 for FE-123 (run run-1) on factory/FE-123-run-1: https://example.invalid/example.invalid/example-org/example-frontend/pull/1.';
const REVIEW_STEPS = ['review-1', 'review-2', 'review-3'];
const FIX_PROMPT = 'src/app.ts:1 [blocking] The heading is wrong\nFix the review findings. Change only allowed paths. Do not edit a frozen test.';
const APPROVE_REVIEW = '{"verdict":"approve","outcome":"approve","problems":[],"findings":[]}';
const PROMPT_LINES = [
  'Allowed paths: src/todos.ts, src/app.ts, src/new-file.ts, src/wide.txt.',
  'Denied paths: none.',
  'Change only allowed paths, write no plan.md in the worktree.',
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

/** An approved plan, a recorded install, and a build that timed out on attempt 1. */
function timedOutBuild(plan = PLAN_BODY): RunStateFixture {
  const state = runStateFixture();
  pointEnvAt(state);
  appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), plan);
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
  writeFileSync(
    join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
    `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
  );
  injectApproval(state);
  createWorktree(state.fx.options());
  state.arrange('building');
  const now = state.fx.deps.toIso(state.fx.deps.now());
  const seed = (step: string, status: 'done' | 'failed', session?: string): void => {
    state.fx.log.upsertStep({
      run_id: 'run-1',
      step,
      attempt: 1,
      role: 'builder',
      model: 'gpt-5.3-codex-high',
      status,
      exit_reason: status === 'failed' ? 'timeout' : undefined,
      cli_session_id: session,
      started_at: now,
      ended_at: now,
    });
  };
  seed('plan', 'done');
  seed('write_tests', 'done');
  seed('build', 'failed', 'session-example-1');
  state.fx.log.appendEvent({
    run_id: 'run-1',
    type: 'worktree_install',
    status: 'ok',
    payload: { path: state.worktree, exit_code: 0 },
  });
  transition(state.context, 'run-1', 'timeout');
  return state;
}

const diffPath = (state: RunStateFixture): string => join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch');

/** A flow A run stopped in `left`, with the plan, approval and worktree a resume needs, and an old saved diff. */
function stoppedIn(left: 'gating' | 'verifying' | 'reviewing' | 'opening_pr', stop: 'budget' | 'killed'): RunStateFixture {
  const state = runStateFixture({ run: { cap_usd_effective: 5 } });
  pointEnvAt(state);
  appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN_BODY);
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
  writeFileSync(
    join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
    `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
  );
  injectApproval(state);
  createWorktree(state.fx.options());
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'evidence'), { recursive: true });
  writeFileSync(diffPath(state), 'diff\n');
  const now = state.fx.deps.toIso(state.fx.deps.now());
  const seed = (step: string, attempt: number, status: 'done' | 'failed'): void => {
    state.fx.log.upsertStep({
      run_id: 'run-1',
      step,
      attempt,
      role: step.startsWith('review') ? 'reviewer' : 'builder',
      model: 'gpt-5.3-codex-high',
      status,
      exit_reason: status === 'failed' ? 'malformed' : undefined,
      started_at: now,
      ended_at: now,
    });
  };
  seed('plan', 1, 'done');
  seed('build', 1, 'done');
  if (left === 'reviewing') {
    seed('review-1', 1, 'failed');
    seed('review-1', 2, 'done');
    state.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'usage',
      step: 'review-1',
      attempt: 2,
      cost_usd: 5.45,
      usage_source: 'reported',
    });
  }
  if (left === 'opening_pr') {
    state.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'review',
      status: 'ok',
      payload: { verdict: 'approve', outcome: 'approve', problems: [] },
    });
  }
  state.arrange(left);
  transition(state.context, 'run-1', stop);
  return state;
}

const budgetStop = (left: Parameters<typeof stoppedIn>[0]): RunStateFixture => stoppedIn(left, 'budget');

/** What `factory kill` leaves when it stops the first fix step of `left` after that step changed `src/app.ts`. */
function killedFix(left: 'gating' | 'verifying'): RunStateFixture {
  const state = stoppedIn(left, 'killed');
  const [step, kind] = left === 'gating' ? (['fix-1', 'fix'] as const) : (['verify-fix-1', 'verify_fail'] as const);
  state.fx.log.appendEvent({ run_id: 'run-1', type: 'loop', payload: { kind } });
  state.fx.log.upsertStep({ run_id: 'run-1', step, attempt: 1, role: 'builder', model: 'gpt-5.3-codex-high', status: 'failed', exit_reason: 'killed' });
  touchApp(state);
  return state;
}

function storedReview(state: RunStateFixture, verdict: 'approve' | 'changes_requested'): void {
  state.fx.log.appendEvent({
    run_id: 'run-1',
    type: 'review',
    status: verdict === 'approve' ? 'ok' : 'failed',
    payload: { verdict, outcome: verdict, problems: [] },
  });
}

/** An allowed-path edit so verifiers see a change and the draft PR has something to commit. */
function touchApp(state: RunStateFixture): void {
  mkdirSync(join(state.worktree, 'src'), { recursive: true });
  writeFileSync(join(state.worktree, 'src', 'app.ts'), 'export const app = 9;\n');
}

function routingRuntime(state: RunStateFixture, scenario: string): { runtime: WorkerRuntime; requests: StepRequest[]; reviewed: string[] } {
  const worker = state.scenarioRuntime(scenario);
  const reviewer = state.scenarioRuntime('review-approve');
  const requests: StepRequest[] = [];
  const reviewed: string[] = [];
  const runtime: WorkerRuntime = {
    id: worker.runtime.id,
    capabilities: () => worker.runtime.capabilities(),
    detectVersion: () => worker.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      if (!REVIEW_STEPS.includes(request.stepId)) return worker.runtime.start(request);
      reviewed.push(readFileSync(diffPath(state), 'utf8'));
      return reviewer.runtime.start(request);
    },
  };
  return { runtime, requests, reviewed };
}

function playedRuntime(state: RunStateFixture, plays: Readonly<Record<string, string>>): { runtime: WorkerRuntime; requests: StepRequest[] } {
  const bound = new Map(Object.entries(plays).map(([id, name]) => [id, state.scenarioRuntime(name)]));
  const fallback = state.scenarioRuntime('fix-ok');
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: fallback.runtime.id,
    capabilities: () => fallback.runtime.capabilities(),
    detectVersion: () => fallback.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      return (bound.get(request.stepId) ?? fallback).runtime.start(request);
    },
  };
  return { runtime, requests };
}

async function resume(
  state: RunStateFixture,
  scenario: string,
  args: string[] = [],
  plays?: Readonly<Record<string, string>>,
  gateExit = 0,
  push = true,
): Promise<{ result: CliRun; requests: StepRequest[]; installs: string[]; gates: string[]; methods: string[]; reviewed: string[] }> {
  const { runtime, requests, reviewed } = plays === undefined ? routingRuntime(state, scenario) : { ...playedRuntime(state, plays), reviewed: [] };
  const installs: string[] = [];
  const gates: string[] = [];
  const codeHost = createRecordingCodeHost({});
  if (push) codeHost.allow('push');
  codeHost.allow('openDraftPr');
  writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
    git(state.fx.repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
  }
  const command = createResumeCommand({
    deps: state.fx.deps,
    runtime,
    cost: COST,
    codeHost,
    installRun: () => {
      installs.push('install');
      return Promise.resolve({ exitCode: 0 });
    },
    gateRun: (commandText, { cwd }) => {
      writePlantedReport(cwd);
      gates.push(commandText);
      return Promise.resolve({ exitCode: gateExit, output: '', timedOut: false });
    },
  });
  pointEnvAt(state);
  const result = await runCapture(['resume', 'FE-123', '--minutes', '+20', ...args, '--json'], {
    cwd: state.fx.repo.path,
    commands: { resume: command },
  });
  return { result, requests, installs, gates, methods: codeHost.calls.map((call) => call.method), reviewed };
}

describe('factory resume continues the real pipeline', () => {
  test('a timed-out build resumes the build step and opens the draft pull request', async () => {
    const state = timedOutBuild();
    const planPath = join(state.runFolder, 'runs', 'run-1', 'plan.md');
    const packPath = join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json');

    const { result, requests, installs, gates, methods } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.message).toBe(OPENED);
    expect(envelope.next_command).toBeNull();
    expect(state.status()).toBe('passed');
    expect(requests.map((request) => request.stepId)).toEqual(['build', 'review-1']);
    expect(requests[0]).toMatchObject({
      stepId: 'build',
      attempt: 2,
      model: 'gpt-5.3-codex-high',
      resumeSessionId: 'session-example-1',
      cwd: state.worktree,
    });
    const prompt = requests[0]?.prompt ?? '';
    expect(prompt).toContain(`Read the approved plan at ${planPath}. It is outside the worktree.`);
    expect(prompt).toContain(`Read the context pack at ${packPath}.`);
    for (const line of PROMPT_LINES) expect(prompt).toContain(line);
    expect(prompt).not.toContain('stub-model');
    expect(state.rows("SELECT id FROM events WHERE type = 'worktree_created'")).toHaveLength(1);
    expect(installs).toEqual([]);
    expect(gates).toEqual(['npm run lint', 'npm run typecheck', 'npm test']);
    expect(methods).toEqual(['push', 'openDraftPr']);
  });

  test('a resume does not rerun plan or write_tests and leaves the frozen test file unchanged', async () => {
    const state = timedOutBuild(TEST_PLAN);
    mkdirSync(join(state.worktree, 'test'), { recursive: true });
    writeFileSync(join(state.worktree, 'test', 'todos.test.ts'), TEST_BYTES);
    writeFileSync(
      join(state.runFolder, 'runs', 'run-1', 'frozen-tests.json'),
      `${JSON.stringify({ files: [{ path: 'test/todos.test.ts', sha256: FROZEN_HASH }] }, null, 2)}\n`,
    );
    const yaml = join(state.fx.sb.home, 'repos', 'example-frontend.yaml');
    writeFileSync(yaml, readFileSync(yaml, 'utf8').replace('  test: npm test\n', '  test: npm test\n  test_report: reports/junit.xml\n'));
    const exclude = git(state.worktree, 'rev-parse', '--git-path', 'info/exclude');
    const excludePath = exclude.startsWith('/') ? exclude : join(state.worktree, exclude);
    mkdirSync(dirname(excludePath), { recursive: true });
    appendFileSync(excludePath, 'reports/\n');
    plantReport(state.worktree, '<testcase name="adds a todo" file="test/todos.test.ts"/>');

    const { result, requests } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(0);
    expect(readFileSync(join(state.worktree, 'test', 'todos.test.ts'), 'utf8')).toBe(TEST_BYTES);
    expect(requests.map((request) => request.stepId)).toEqual(['build', 'review-1']);
  });

  test('a plan that changed after approval is refused before any step', async () => {
    const state = timedOutBuild();
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN_BODY.replace('Example plan.', 'Example plan changed.'));

    const { result, requests } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(2);
    expect(parseEnvelope(result).errors[0]).toMatchObject({
      code: 'plan_changed_since_approval',
      message: 'Run run-1 is not approved for the current plan.md, so it cannot start building.',
    });
    expect(requests).toEqual([]);
    expect(state.status()).toBe('timeout');
    expect(state.rows("SELECT type FROM events WHERE type = 'resumed'")).toEqual([]);
  });

  test('a missing context pack is refused as pack_missing before any step', async () => {
    const state = timedOutBuild();
    rmSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'));

    const { result, requests } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(2);
    expect(parseEnvelope(result).errors[0]?.code).toBe('pack_missing');
    expect(parseEnvelope(result).next_command).toBe('factory plan FE-123');
    expect(requests).toEqual([]);
  });

  test('a build that stops needs_human names the step, the model and the agent text', async () => {
    const state = timedOutBuild();

    const { result } = await resume(state, 'build-refused');

    expect(result.exitCode, result.stderr).toBe(1);
    const envelope = parseEnvelope(result);
    expect(envelope.errors[0]?.message).toBe(
      'The build step for FE-123 stopped as needs_human. build (gpt-5.3-codex-high): model refused',
    );
    expect(envelope.next_command).toBe('factory status FE-123');
    expect(state.status()).toBe('needs_human');
  });
});

describe('factory resume after a kill during a fix step', () => {
  test.each(['gating', 'verifying'] as const)('a fix killed in %s is in the diff that review-1 reads', async (left) => {
    const state = killedFix(left);

    const { result, requests, reviewed } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests.map((request) => request.stepId)).toEqual(['review-1']);
    expect(reviewed).toEqual([expect.stringContaining('+export const app = 9;')]);
  });

  test('a diff that cannot be saved before the review stops needs_human and starts no reviewer', async () => {
    const state = killedFix('gating');
    rmSync(diffPath(state));
    mkdirSync(diffPath(state));

    const { result, requests, methods } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(1);
    expect(parseEnvelope(result).errors[0]?.code).toBe('evidence_diff_failed');
    expect(state.status()).toBe('needs_human');
    expect(requests).toEqual([]);
    expect(methods).toEqual([]);
  });
});

describe('factory resume after a budget stop', () => {
  test('a budget stop whose review-1 is done and has no review event runs review-1 again and opens the draft PR', async () => {
    const state = budgetStop('reviewing');
    touchApp(state);

    const { result, requests, methods } = await resume(state, 'build-edit', ['--cap', '+$2']);

    expect(result.exitCode, result.stderr).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.message).toBe(OPENED);
    expect(envelope.next_command).toBeNull();
    expect(state.status()).toBe('passed');
    expect(capOf(state)).toBe(7);
    expect(requests.map((request) => request.stepId)).toEqual(['review-1']);
    expect(requests[0]).toMatchObject({ attempt: 3, role: 'reviewer', readOnly: true });
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'review'")).toEqual([{ payload_json: APPROVE_REVIEW }]);
    expect(state.rows("SELECT id FROM events WHERE type = 'draft_pr'")).toHaveLength(1);
    expect(methods).toEqual(['push', 'openDraftPr']);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'review.md'), 'utf8').startsWith('# Review\n\nVerdict: approve\nOutcome: approve\n')).toBe(true);
  });

  test('a resumed review that keeps asking for changes stops needs_human and is never passed', async () => {
    const state = budgetStop('reviewing');
    touchApp(state);

    const { result, requests } = await resume(state, 'fix-ok', ['--cap', '+$2'], {
      'review-1': 'review-changes',
      'review-2': 'review-changes',
      'review-3': 'review-changes',
      'review-fix-1': 'fix-ok',
      'review-fix-2': 'fix-ok',
    });

    expect(result.exitCode, result.stderr).toBe(1);
    const envelope = parseEnvelope(result);
    expect(envelope.errors[0]).toMatchObject({
      code: 'review_failed',
      message: 'Review of FE-123 needs a human: 1 blocking finding.',
    });
    expect(envelope.next_command).toBe('factory status FE-123');
    expect(state.status()).toBe('needs_human');
    expect(requests.map((request) => request.stepId)).toEqual(['review-1', 'review-fix-1', 'review-2', 'review-fix-2', 'review-3']);
    expect(requests[0]).toMatchObject({ attempt: 3 });
    expect(requests.find((request) => request.stepId === 'review-fix-1')?.prompt).toBe(FIX_PROMPT);
  });

  test('a budget stop in gating runs the gates and the review, and does not pass with no work', async () => {
    const state = budgetStop('gating');
    touchApp(state);

    const { result, requests, gates } = await resume(state, 'build-edit', ['--cap', '+$2']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(gates).toEqual(['npm run lint', 'npm run typecheck', 'npm test']);
    expect(requests.map((request) => request.stepId)).toEqual(['review-1']);
    expect(state.status()).toBe('passed');
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'review'")).toEqual([{ payload_json: APPROVE_REVIEW }]);
    expect(state.rows("SELECT id FROM events WHERE type = 'draft_pr'")).toHaveLength(1);
  });

  test('a fix from before the stop is not repeated and counts toward the limit', async () => {
    const state = budgetStop('gating');
    touchApp(state);
    state.fx.log.appendEvent({ run_id: 'run-1', type: 'loop', payload: { kind: 'fix' } });
    state.fx.log.upsertStep({ run_id: 'run-1', step: 'fix-1', attempt: 1, role: 'builder', model: 'gpt-5.3-codex-high', status: 'done' });

    const { result, requests } = await resume(state, 'fix-ok', ['--cap', '+$2'], undefined, 1);

    expect(result.exitCode, result.stderr).toBe(1);
    expect(parseEnvelope(result).errors[0]).toMatchObject({ code: 'gates_failed' });
    expect(requests.map((request) => request.stepId)).toEqual(['fix-2']);
    expect(state.status()).toBe('needs_human');
  });

  test('a budget stop in verifying runs the review and does not pass with no work', async () => {
    const state = budgetStop('verifying');
    touchApp(state);

    const { result, requests, gates } = await resume(state, 'build-edit', ['--cap', '+$2']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(gates).toEqual([]);
    expect(requests.map((request) => request.stepId)).toEqual(['review-1']);
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'verifier' ORDER BY id")).toEqual([
      { payload_json: '{"verifier":"plan_conformance","status":"pass"}' },
      { payload_json: '{"verifier":"ac_check","status":"pass"}' },
    ]);
    expect(state.status()).toBe('passed');
    expect(state.rows("SELECT id FROM events WHERE type = 'draft_pr'")).toHaveLength(1);
  });

  test('a review fix stopped on budget after a saved review is checked and reviewed again', async () => {
    const state = budgetStop('reviewing');
    touchApp(state);
    storedReview(state, 'changes_requested');
    state.fx.log.appendEvent({ run_id: 'run-1', type: 'loop', payload: { kind: 'review' } });
    state.fx.log.upsertStep({ run_id: 'run-1', step: 'review-fix-1', attempt: 1, role: 'builder', model: 'gpt-5.3-codex-high', status: 'done' });

    const { result, requests, gates } = await resume(state, 'fix-ok', ['--cap', '+$2']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(gates).toEqual(['npm run lint', 'npm run typecheck', 'npm test']);
    expect(requests.map((request) => request.stepId)).toEqual(['review-2']);
    expect(state.status()).toBe('passed');
  });

  test('a review whose event is saved and has no fix yet runs again', async () => {
    const state = budgetStop('reviewing');
    touchApp(state);
    storedReview(state, 'changes_requested');

    const { result, requests } = await resume(state, 'fix-ok', ['--cap', '+$2']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests.map((request) => request.stepId)).toEqual(['review-1']);
  });

  test('a commit whose push failed is pushed on resume and opens one draft PR', async () => {
    const state = budgetStop('opening_pr');
    touchApp(state);
    const failed = await resume(state, 'build-edit', ['--cap', '+$2'], undefined, 0, false);
    expect(parseEnvelope(failed.result).errors[0]).toMatchObject({ code: 'pr_push_failed', next: expect.stringContaining('factory resume FE-123') });
    const committed = git(state.worktree, 'rev-parse', 'HEAD');

    const { result, methods } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(0);
    expect(git(state.worktree, 'rev-parse', 'HEAD')).toBe(committed);
    expect(methods).toEqual(['push', 'openDraftPr']);
    expect(state.rows("SELECT id FROM events WHERE type = 'draft_pr'")).toHaveLength(1);
  });

  test('a run stopped in opening_pr with nothing changed still fails to commit', async () => {
    const state = budgetStop('opening_pr');

    const { result, methods } = await resume(state, 'build-edit', ['--cap', '+$2']);

    expect(parseEnvelope(result).errors[0]?.code).toBe('pr_commit_failed');
    expect(methods).toEqual([]);
  });

  test('a run stopped in opening_pr opens the draft PR and does not start review-1', async () => {
    const state = budgetStop('opening_pr');
    touchApp(state);

    const { result, requests, methods } = await resume(state, 'build-edit', ['--cap', '+$2']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests).toEqual([]);
    expect(methods).toEqual(['push', 'openDraftPr']);
    expect(state.status()).toBe('passed');
    expect(state.rows("SELECT id FROM events WHERE type = 'draft_pr'")).toHaveLength(1);
  });

  test('a budget stop in review resumed with --cap +$2 records one resumed event', async () => {
    const state = budgetStop('reviewing');
    touchApp(state);
    const { runtime, requests } = routingRuntime(state, 'build-edit');
    const codeHost = createRecordingCodeHost({});
    codeHost.allow('push');
    codeHost.allow('openDraftPr');
    writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
    if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
      git(state.fx.repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
    }
    const command = createResumeCommand({
      deps: state.fx.deps,
      runtime,
      cost: COST,
      codeHost,
      installRun: () => Promise.resolve({ exitCode: 0 }),
      gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    });
    pointEnvAt(state);

    const result = await runCapture(['resume', 'FE-123', '--cap', '+$2', '--json'], {
      cwd: state.fx.repo.path,
      commands: { resume: command },
    });

    expect(result.exitCode, result.stderr).toBe(0);
    const resumed = state
      .rows("SELECT payload_json FROM events WHERE type = 'resumed'")
      .map((row) => JSON.parse(String(row.payload_json)) as { from: string; step: string | null; cap_usd_effective: number; minutes_added: number | null });
    expect(resumed).toEqual([
      expect.objectContaining({
        from: 'budget',
        step: null,
        cap_usd_effective: 7,
        minutes_added: null,
      }),
    ]);
    expect(requests[0]?.stepId).toBe('review-1');
  });

  test('a planning timeout with no plan.md plans again with the protected paths saved in the pack, and approve agrees', async () => {
    const state = runStateFixture();
    pointEnvAt(state);
    appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
    mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
    writeFileSync(
      join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'),
      '{"criteria":[{"ac":1,"text":"Example criteria"},{"ac":2,"text":"Another criterion"}],"protected_globs":[]}\n',
    );
    writeFileSync(
      join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
      `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
    );
    createWorktree(state.fx.options());
    transition(state.context, 'run-1', 'routing');
    transition(state.context, 'run-1', 'planning');
    const now = state.fx.deps.toIso(state.fx.deps.now());
    state.fx.log.upsertStep({
      run_id: 'run-1',
      step: 'plan',
      attempt: 1,
      role: 'planner',
      model: 'gpt-5.3-codex-high',
      status: 'failed',
      exit_reason: 'timeout',
      started_at: now,
      ended_at: now,
    });
    transition(state.context, 'run-1', 'timeout');
    // Protected after the pack was saved. The planner's plan names this file.
    appendFileSync(join(state.fx.sb.home, 'repos', 'example-frontend.yaml'), 'protected_globs:\n  - src/todos.ts\n');
    const { runtime, requests } = routingRuntime(state, 'plan-only');
    const command = createResumeCommand({
      deps: state.fx.deps,
      runtime,
      cost: COST,
    });

    const result = await runCapture(['resume', 'FE-123', '--minutes', '+15', '--json'], {
      cwd: state.fx.repo.path,
      commands: { resume: command },
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result).next_command).toBe('factory approve FE-123');
    expect(state.status()).toBe('awaiting_approval');
    expect(requests.map((request) => request.stepId)).toEqual(['plan']);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), 'utf8')).toContain('# Plan');

    const approved = await runCapture(['approve', 'FE-123', '--json'], {
      cwd: state.fx.repo.path,
      commands: { approve: createApproveCommand({ deps: state.fx.deps }) },
    });
    expect(approved.exitCode, approved.stderr).toBe(0);
    expect(parseEnvelope(approved).next_command).toBe('factory run FE-123');
  });
});
