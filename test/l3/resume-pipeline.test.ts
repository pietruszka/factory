import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createResumeCommand } from '../../src/cli/resume.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { transition } from '../../src/run-state/transition.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { pointEnvAt } from '../support/resume.js';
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
  writeFileSync(join(state.runFolder, 'plan.md'), plan);
  mkdirSync(join(state.runFolder, 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'context', 'pack.json'), PACK);
  writeFileSync(
    join(state.runFolder, 'ticket.json'),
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

function routingRuntime(state: RunStateFixture, scenario: string): { runtime: WorkerRuntime; requests: StepRequest[] } {
  const worker = state.scenarioRuntime(scenario);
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
  return { runtime, requests };
}

async function resume(state: RunStateFixture, scenario: string, args: string[] = []): Promise<{ result: CliRun; requests: StepRequest[]; installs: string[]; gates: string[]; methods: string[] }> {
  const { runtime, requests } = routingRuntime(state, scenario);
  const installs: string[] = [];
  const gates: string[] = [];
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
    installRun: () => {
      installs.push('install');
      return Promise.resolve({ exitCode: 0 });
    },
    gateRun: (commandText) => {
      gates.push(commandText);
      return Promise.resolve({ exitCode: 0, output: '', timedOut: false });
    },
  });
  pointEnvAt(state);
  const result = await runCapture(['resume', 'FE-123', '--minutes', '+20', ...args, '--json'], {
    cwd: state.fx.repo.path,
    commands: { resume: command },
  });
  return { result, requests, installs, gates, methods: codeHost.calls.map((call) => call.method) };
}

describe('factory resume continues the real pipeline', () => {
  test('a timed-out build resumes the build step and opens the draft pull request', async () => {
    const state = timedOutBuild();
    const planPath = join(state.runFolder, 'plan.md');
    const packPath = join(state.runFolder, 'context', 'pack.json');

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
      join(state.runFolder, 'frozen-tests.json'),
      `${JSON.stringify({ files: [{ path: 'test/todos.test.ts', sha256: FROZEN_HASH }] }, null, 2)}\n`,
    );

    const { result, requests } = await resume(state, 'build-edit');

    expect(result.exitCode, result.stderr).toBe(0);
    expect(readFileSync(join(state.worktree, 'test', 'todos.test.ts'), 'utf8')).toBe(TEST_BYTES);
    expect(requests.map((request) => request.stepId)).toEqual(['build', 'review-1']);
  });

  test('a plan that changed after approval is refused before any step', async () => {
    const state = timedOutBuild();
    writeFileSync(join(state.runFolder, 'plan.md'), PLAN_BODY.replace('Example plan.', 'Example plan changed.'));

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
