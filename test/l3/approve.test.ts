import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createApproveCommand } from '../../src/cli/approve.js';
import type { RunCliOptions } from '../../src/cli/main.js';
import { createResumeCommand } from '../../src/cli/resume.js';
import { createReviseCommand } from '../../src/cli/revise.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { FactoryError } from '../../src/platform/errors.js';
import { writeProgress } from '../../src/run-folder/progress.js';
import { approvalIsCurrent, assertApprovalCurrent } from '../../src/run-state/approval.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { pointEnvAt } from '../support/resume.js';
import {
  cleanupRunStateTest,
  runStateFixture,
  type InstrumentedRuntime,
  type RunStateFixture,
} from '../support/run-state.js';
import { scopeConfig } from '../support/write-scope.js';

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

const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/example.test.ts::example criterion"\n  - ac: 2\n    test: "test/example.test.ts::another criterion"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
const PLAN_HASH = 'd9227852250428d7839a7af78756e6747ce901d0426f7dd6b282b0a93468caa4';
const REVISED_BODY = PLAN_BODY.replace('Example plan.', 'Revised plan.');
const HAND_EDIT = '\nA hand edit.\n';
const HAND_HASH = '2d928d5be355c7d139f6cb7bbc56c61d637154f6978f03ec58b168d82ad8277c';
const BAD_PLAN = '---\ndeny_paths: []\nac_checks: []\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
const BLOCKING_PLAN = PLAN_BODY.replace(
  'open_questions: []',
  'open_questions:\n  - question: Which file owns the heading?\n    blocking: true',
);
const PACK = '{"criteria":[{"ac":1,"text":"Example criteria"}],"protected_globs":[]}\n';
const COST = { rateTable: {}, minutes: 30, expectedUsage: [] };
const CHANGES = 'Rename the goal.';
const ALREADY = 'FE-123 (run run-1) is already approved for this plan. Nothing was written.';
const STALE = 'Run run-1 is not approved for the current plan.md, so it cannot start building.';
const FIRST_LINE = 'Revised FE-123 (run run-1); it is awaiting_approval. The previous approval no longer matches.';

const current = (state: RunStateFixture): Parameters<typeof approvalIsCurrent>[0] => ({
  env: state.context.env,
  reader: state.fx.reader,
  repo: 'example-frontend',
  ticket: 'FE-123',
  runId: 'run-1',
});

/** A run `awaiting_approval` with a plan and a context pack in its run folder. `pack: null` writes no pack. */
function arrange(opts: { plan?: string; pack?: string | null; status?: string } = {}): RunStateFixture {
  const state = runStateFixture();
  pointEnvAt(state);
  state.arrange(opts.status ?? 'awaiting_approval');
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), opts.plan ?? PLAN_BODY);
  if (opts.pack !== null) {
    mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), opts.pack ?? PACK);
  }
  return state;
}

/** `arrange` plus the worktree and a fake planner, for the tests that call `runPlan`. */
function arrangeForRevise(): { state: RunStateFixture; worker: InstrumentedRuntime } {
  const state = arrange();
  createWorktree(state.fx.options());
  return { state, worker: state.scenarioRuntime('plan-revise') };
}

/** Several fixtures can live in one test, so each call points the environment at its own home first. */
const run = (state: RunStateFixture, argv: string[], commands: RunCliOptions['commands']): Promise<CliRun> => {
  pointEnvAt(state);
  return runCapture([...argv, '--json'], { cwd: state.fx.repo.path, commands });
};

const approve = (state: RunStateFixture, args: string[] = []) =>
  run(state, ['approve', 'FE-123', ...args], { approve: createApproveCommand({ deps: state.fx.deps }) });

function revise(state: RunStateFixture, worker: InstrumentedRuntime, changes = CHANGES): Promise<CliRun> {
  const tempDir = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  return run(state, ['revise', 'FE-123', '--changes', changes], {
    revise: createReviseCommand({
      deps: state.fx.deps,
      runtime: () => worker.runtime,
      model: 'test-model',
      writeScope: { config: scopeConfig(), tempDir },
      cost: COST,
    }),
  });
}

function resume(
  state: RunStateFixture,
  args: string[],
  worker?: InstrumentedRuntime,
): Promise<CliRun> {
  if (worker === undefined) {
    return run(state, ['resume', 'FE-123', ...args], { resume: createResumeCommand({ deps: state.fx.deps }) });
  }
  const command = createResumeCommand({ deps: state.fx.deps, runtime: worker.runtime, cost: COST });
  return run(state, ['resume', 'FE-123', ...args], { resume: command });
}

/** The planner model comes from the config when `resume --changes` has no injected one. */
function configurePlanner(state: RunStateFixture): void {
  appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
}

const approvals = (state: RunStateFixture) =>
  state.rows('SELECT run_id, plan_hash, hash_algo, approver, client, approved_at FROM approvals ORDER BY id');
const eventCount = (state: RunStateFixture): number => Number(state.rows('SELECT COUNT(*) AS n FROM events')[0]?.n);
const loops = (state: RunStateFixture) => state.rows("SELECT payload_json FROM events WHERE type = 'loop' ORDER BY id");
const planApproved = (state: RunStateFixture): string => readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'), 'utf8');
const planText = (state: RunStateFixture): string => readFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), 'utf8');

function thrown(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** Asserts a refusal envelope, and that nothing was approved. */
function expectRefusal(result: CliRun, error: { code: string; exit?: number; next_command: string | null }): void {
  expect(result.exitCode, result.stderr).toBe(error.exit ?? 2);
  const envelope = parseEnvelope(result);
  expect(envelope.errors[0]?.code).toBe(error.code);
  expect(envelope.next_command).toBe(error.next_command);
}

describe('factory approve', () => {
  test('factory approve records the plan hash and leaves the run awaiting_approval', async () => {
    const state = arrange();
    const events = eventCount(state);

    const result = await approve(state);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result)).toMatchObject({
      command: 'approve',
      message: `Approved FE-123 (run run-1) with plan hash ${PLAN_HASH}. Approver user, client cli.`,
      next_command: 'factory run FE-123',
      data: { status: 'awaiting_approval', plan_hash: PLAN_HASH },
    });
    expect(approvals(state)).toEqual([
      {
        run_id: 'run-1',
        plan_hash: PLAN_HASH,
        hash_algo: 'sha256',
        approver: 'user',
        client: 'cli',
        // The fixture clock is fixed at its start time, so the value is a literal.
        approved_at: '2026-01-01T10:00:00.000Z',
      },
    ]);
    const approvedAt = String(approvals(state)[0]?.approved_at);
    expect(planApproved(state)).toBe(
      `hash: ${PLAN_HASH}\napprover: user\nclient: cli\napproved_at: ${approvedAt}\n`,
    );
    expect(state.status()).toBe('awaiting_approval');
    expect(eventCount(state)).toBe(events);
  });

  test('assertApprovalCurrent refuses a plan edited outside the progress section', async () => {
    const state = arrange();
    await approve(state);
    appendFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), HAND_EDIT);

    const error = thrown(() => assertApprovalCurrent(current(state)));

    expect(error).toBeInstanceOf(FactoryError);
    expect(error).toMatchObject({
      code: 'plan_changed_since_approval',
      exitCode: 2,
      message: STALE,
      nextCommand: 'factory approve FE-123',
    });
    const again = await approve(state);
    expect(again.exitCode, again.stderr).toBe(0);
    expect(approvals(state)).toHaveLength(2);
    expect(approvals(state)[1]?.plan_hash).toBe(HAND_HASH);
    expect(planApproved(state)).toContain(`hash: ${HAND_HASH}`);
    expect(state.status()).toBe('awaiting_approval');
  });

  test('a progress-section edit stays approved', async () => {
    const state = arrange();
    await approve(state);
    const approved = planApproved(state);
    writeProgress({
      env: state.context.env,
      repo: 'example-frontend',
      ticket: 'FE-123',
      runId: 'run-1',
      progress: { currentStep: 'implement', doneSteps: ['plan'], lastResult: 'ok' },
    });
    const events = eventCount(state);

    expect(planText(state)).toContain('<!-- factory:progress:begin -->');
    expect(planText(state)).toContain('Current step: implement');
    expect(approvalIsCurrent(current(state))).toBe(true);
    const again = await approve(state);
    expect(parseEnvelope(again).message).toBe(ALREADY);
    expect(approvals(state)).toHaveLength(1);
    expect(planApproved(state)).toBe(approved);
    expect(eventCount(state)).toBe(events);
  });

  test('a plan.approved with a repeated field is not current', async () => {
    const state = arrange();
    await approve(state);
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'), `hash: ${'0'.repeat(64)}\n${planApproved(state)}`);

    expect(approvalIsCurrent(current(state))).toBe(false);
  });

  test('a second factory approve writes nothing and says it was already approved', async () => {
    const state = arrange();
    await approve(state);
    const approved = planApproved(state);
    const events = eventCount(state);

    const again = await approve(state);

    expect(again.exitCode, again.stderr).toBe(0);
    expect(parseEnvelope(again)).toMatchObject({ message: ALREADY, next_command: 'factory run FE-123' });
    expect(approvals(state)).toHaveLength(1);
    expect(planApproved(state)).toBe(approved);
    expect(eventCount(state)).toBe(events);
  });

  test('factory approve refuses a run that is not awaiting_approval', async () => {
    const state = arrange({ status: 'building' });

    const result = await approve(state);

    expectRefusal(result, { code: 'not_awaiting_approval', next_command: 'factory status FE-123' });
    expect(parseEnvelope(result).errors[0]?.message).toBe('Run run-1 of FE-123 is building, not awaiting_approval.');
    expect(approvals(state)).toEqual([]);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);
    expect(state.status()).toBe('building');
  });

  test('factory approve refuses an invalid plan and a blocking question', async () => {
    const invalid = arrange({ plan: BAD_PLAN });
    const refusedInvalid = await approve(invalid);

    expectRefusal(refusedInvalid, { code: 'plan_invalid', next_command: 'factory approve FE-123' });
    expect(parseEnvelope(refusedInvalid).errors[0]?.message).toBe('plan.md front matter is missing allowed_paths.');
    expect(approvals(invalid)).toEqual([]);
    expect(existsSync(join(invalid.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);

    const blocking = arrange({ plan: BLOCKING_PLAN });
    const refusedBlocking = await approve(blocking);

    expectRefusal(refusedBlocking, { code: 'plan_not_approvable', next_command: 'factory revise FE-123' });
    const message = String(parseEnvelope(refusedBlocking).errors[0]?.message);
    expect(message.startsWith('This plan has blocking questions, so it cannot be approved yet.')).toBe(true);
    expect(message).toContain('Which file owns the heading?');
    expect(approvals(blocking)).toEqual([]);
    expect(existsSync(join(blocking.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);
  });

  test('factory resume refuses to build a plan that changed after approval', async () => {
    const state = arrange();
    await approve(state);
    appendFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), HAND_EDIT);

    const result = await resume(state, []);

    expectRefusal(result, { code: 'plan_changed_since_approval', next_command: 'factory approve FE-123' });
    expect(parseEnvelope(result).errors[0]?.message).toBe(STALE);
    expect(state.status()).toBe('awaiting_approval');
    expect(approvals(state)).toHaveLength(1);
  });

  test('a change to a part after approval voids the approval (FAC-328)', async () => {
    const parts = 'open_questions: []\nparts:\n  - title: One\n    goal: Do it.\n    allowed_paths: [src/todos.ts]\n    criteria: [1]\n';
    const plan = PLAN_BODY.replace('open_questions: []\n', parts);
    const state = arrange({ plan });
    expect((await approve(state)).exitCode).toBe(0);
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), plan.replace('title: One', 'title: Two'));

    const result = await resume(state, []);

    expectRefusal(result, { code: 'plan_changed_since_approval', next_command: 'factory approve FE-123' });
  });

  test('factory approve --client opencode records that client', async () => {
    const direct = arrange();
    const viaResume = arrange();

    const first = await approve(direct, ['--client', 'opencode']);
    const second = await resume(viaResume, ['--approve', '--client', 'opencode']);

    expect(first.exitCode, first.stderr).toBe(0);
    expect(second.exitCode, second.stderr).toBe(0);
    for (const state of [direct, viaResume]) {
      expect(approvals(state)[0]).toMatchObject({ plan_hash: PLAN_HASH, approver: 'user', client: 'opencode' });
      expect(planApproved(state)).toContain('approver: user\nclient: opencode\n');
    }
    expect(parseEnvelope(first).data).toMatchObject({ client: 'opencode' });
    expect(parseEnvelope(second).data).toMatchObject({ client: 'opencode' });
  });

  test('a missing or corrupt context pack is pack_missing', async () => {
    for (const pack of [null, '{']) {
      const state = arrange({ pack });

      const result = await approve(state);

      expectRefusal(result, { code: 'pack_missing', next_command: 'factory plan FE-123' });
      const worker = state.scenarioRuntime('plan-revise');
      expectRefusal(await revise(state, worker), { code: 'pack_missing', next_command: 'factory plan FE-123' });
      expect(loops(state)).toEqual([]);
      expect(approvals(state)).toEqual([]);
      expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);
    }
  });

  test('a bad --client and combined resume flags are refused', async () => {
    const state = arrange();

    const bad = await approve(state, ['--client', 'Oops']);

    expectRefusal(bad, { code: 'client_invalid', next_command: null });
    expect(parseEnvelope(bad).errors[0]?.message).toContain('Oops');
    const cases: Array<[string[], string]> = [
      [['--approve', '--from', 'plan'], 'factory resume does not combine --approve or --changes with --from, --cap or --minutes.'],
      [['--changes', 'x', '--cap', '+$2'], 'factory resume does not combine --approve or --changes with --from, --cap or --minutes.'],
      [['--approve', '--changes', 'x'], 'factory resume takes only one of --approve and --changes.'],
      [['--client', 'opencode'], 'factory resume accepts --client only with --approve.'],
    ];
    for (const [args, message] of cases) {
      const result = await resume(state, args);

      expectRefusal(result, { code: 'invalid_usage', next_command: 'factory help' });
      expect(parseEnvelope(result).errors[0]?.message).toBe(message);
    }
    expect(approvals(state)).toEqual([]);
  });
});

describe('factory revise', () => {
  test('factory revise rewrites the plan, voids the approval and records a revision', async () => {
    const { state, worker } = arrangeForRevise();
    await approve(state);

    const result = await revise(state, worker);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result)).toMatchObject({
      command: 'revise',
      message: `${FIRST_LINE}\n- Example plan.\n+ Revised plan.`,
      next_command: 'factory approve FE-123',
    });
    expect(planText(state)).toBe(REVISED_BODY);
    expect(existsSync(join(state.worktree, 'plan.md'))).toBe(false);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);
    expect(approvals(state)).toHaveLength(1);
    expect(approvals(state)[0]?.plan_hash).toBe(PLAN_HASH);
    expect(loops(state).map((row) => JSON.parse(String(row.payload_json)))).toEqual([{ kind: 'revision' }]);
    expect(Object.keys(JSON.parse(String(loops(state)[0]?.payload_json)))).toEqual(['kind']);
    expect(worker.requests[0]?.prompt).toContain(CHANGES);
    expect(state.status()).toBe('awaiting_approval');
  });

  test('a third factory revise stops needs_human and records no third loop', async () => {
    const { state, worker } = arrangeForRevise();
    await revise(state, worker);
    await revise(state, worker);

    expect(state.status()).toBe('awaiting_approval');
    expect(loops(state).map((row) => JSON.parse(String(row.payload_json)))).toEqual([{ kind: 'revision' }, { kind: 'revision' }]);

    const third = await revise(state, worker);

    expectRefusal(third, { code: 'revision_limit', exit: 1, next_command: 'factory status FE-123' });
    expect(parseEnvelope(third).errors[0]?.message).toBe(
      'Run run-1 of FE-123 has used its 2 revisions, so it is needs_human. Nothing was revised.',
    );
    expect(state.status()).toBe('needs_human');
    expect(loops(state)).toHaveLength(2);
    expect(worker.requests).toHaveLength(2);
  });

  test('factory resume --approve and --changes match approve and revise', async () => {
    const [direct, alias] = [arrange(), arrange()];
    const approved = await approve(direct);
    const aliasApproved = await resume(alias, ['--approve']);

    expect(parseEnvelope(approved).command).toBe('approve');
    expect(parseEnvelope(aliasApproved).command).toBe('resume');
    expect(parseEnvelope(aliasApproved).message).toBe(parseEnvelope(approved).message);
    expect(parseEnvelope(aliasApproved).data).toEqual(parseEnvelope(approved).data);
    expect(approvals(alias)).toEqual(approvals(direct));
    expect(planApproved(alias)).toBe(planApproved(direct));

    const revised = arrangeForRevise();
    const aliasRevised = arrangeForRevise();
    configurePlanner(aliasRevised.state);
    const viaRevise = await revise(revised.state, revised.worker);
    const viaResume = await resume(aliasRevised.state, ['--changes', CHANGES], aliasRevised.worker);

    expect(viaResume.exitCode, viaResume.stderr).toBe(0);
    expect(parseEnvelope(viaRevise).command).toBe('revise');
    expect(parseEnvelope(viaResume).command).toBe('resume');
    expect(parseEnvelope(viaResume).message).toBe(parseEnvelope(viaRevise).message);
    expect(parseEnvelope(viaResume).data).toEqual(parseEnvelope(viaRevise).data);
    expect(approvals(aliasRevised.state)).toEqual(approvals(revised.state));
    expect(planText(aliasRevised.state)).toBe(planText(revised.state));
  });

  test('a revise that returns the same bytes still voids the approval', async () => {
    const state = arrange();
    createWorktree(state.fx.options());
    await approve(state);

    const result = await revise(state, state.scenarioRuntime('plan-only'));

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result).message).toContain('The plan text is unchanged.');
    expect(planText(state)).toBe(PLAN_BODY);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);
    expect(approvals(state)).toHaveLength(1);
    expect(approvals(state)[0]?.plan_hash).toBe(PLAN_HASH);
    expect(approvalIsCurrent(current(state))).toBe(false);
  });

  test('a revise that stops does not void, and resume waits for approval without a build', async () => {
    const state = arrange();
    createWorktree(state.fx.options());
    await approve(state);
    const approved = planApproved(state);

    const stopped = await revise(state, state.scenarioRuntime('plan-stopped'));

    expectRefusal(stopped, { code: 'plan_stopped', exit: 1, next_command: 'factory status FE-123' });
    expect(state.status()).toBe('needs_human');
    expect(planApproved(state)).toBe(approved);
    expect(planText(state)).toBe(PLAN_BODY);
    expect(loops(state)).toHaveLength(1);

    const worker = state.scenarioRuntime('edits');
    const resumed = await resume(state, [], worker);

    expect(resumed.exitCode, resumed.stderr).toBe(0);
    expect(parseEnvelope(resumed).message).toContain('That plan is still approved, so factory run FE-123 builds it as it is.');
    expect(worker.requests).toEqual([]);
    expect(state.status()).toBe('awaiting_approval');
    expect(planApproved(state)).toBe(approved);
  });

  test('a revise whose planner timed out, never approved, resumes to awaiting_approval and can be approved', async () => {
    const state = arrange();
    createWorktree(state.fx.options());
    const slow = state.scenarioRuntime('plan-revise', () => state.fx.deps.advance(31 * 60_000));
    await revise(state, slow);
    expect(state.status()).toBe('timeout');
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'run_stop' ORDER BY id DESC LIMIT 1")[0]?.payload_json).toContain('factory resume FE-123');

    const worker = state.scenarioRuntime('edits');
    const resumed = await resume(state, [], worker);

    expect(resumed.exitCode, resumed.stderr).toBe(0);
    expect(parseEnvelope(resumed)).toMatchObject({ data: { status: 'awaiting_approval', approvable: true }, next_command: null });
    expect(worker.requests).toEqual([]);
    expect(planText(state)).toBe(PLAN_BODY);
    expect((await approve(state)).exitCode).toBe(0);
  });

  test('a revise stores a shadow verdict and stays awaiting_approval', async () => {
    const { state, worker } = arrangeForRevise();

    const result = await revise(state, worker);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(state.status()).toBe('awaiting_approval');
    const verdicts = state.rows('SELECT plan_hash, would_approve, rows_json FROM shadow_verdicts ORDER BY id');
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]?.plan_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verdicts[0]?.plan_hash).not.toBe(PLAN_HASH);
    expect(verdicts[0]?.would_approve).toBe(0);
    expect(verdicts[0]?.rows_json).toBe(
      JSON.stringify([
        { item: 'front_matter', ok: true, note: 'valid' },
        { item: 'ac_map', ok: true, note: 'complete' },
        { item: 'paths_in_tier', ok: false, note: 'tier was not recorded' },
        { item: 'blocking_questions', ok: true, note: 'none' },
      ]),
    );
  });
});
