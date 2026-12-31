import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { DEFAULT_MODELS, renderModelsSectionYaml, type CompleteModelsSection } from '../../src/config/models.js';
import { killRun } from '../../src/kill/kill-run.js';
import { createRecordingCodeHost, type RecordingCodeHost } from '../../src/ports/code-host.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';

const PACK = '{"criteria":[{"ac":1,"text":"Example criteria"}],"protected_globs":[]}\n';
const TWO = '{"criteria":[{"ac":1,"text":"First criterion"},{"ac":2,"text":"Second criterion"}],"protected_globs":[]}\n';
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
const STATUS = 'factory status FE-123';
const FIX_LINE = 'Fix the review findings. Change only allowed paths. Do not edit a frozen test.';
const CHECK_NEXT = 'Check the run with `factory status FE-123`.';
const DEFAULT_COMMANDS = ['npm run lint', 'npm run typecheck', 'npm test'];
const REVIEW_FAILED_NEXT = 'The run is needs_human. The draft PR is not built yet.';
const PROTECT_README = 'protected_globs:\n  - README.md\n';

const REVIEW_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'criteria', 'findings'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'changes_requested'] },
    criteria: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ac', 'status'],
        properties: {
          ac: { type: 'integer', minimum: 1 },
          status: { type: 'string', enum: ['met', 'unmet'] },
        },
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'text'],
        properties: {
          severity: { type: 'string', enum: ['blocking', 'minor'] },
          file: { type: 'string' },
          line: { type: 'integer', minimum: 1 },
          text: { type: 'string' },
        },
      },
    },
  },
};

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
  review4?: string;
  fix1?: string;
  fix2?: string;
}

interface ByStep {
  runtime: WorkerRuntime;
  requests: StepRequest[];
}

interface ArrangeOptions {
  plan: string;
  pack?: string;
  repoAppend?: string;
  models?: CompleteModelsSection;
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
  nextCommand: string;
}

interface ReviewRow {
  gate: string;
  item: string;
  ok: boolean;
  note: string | null;
}

const PASS: ScriptedRun = { exitCode: 0, output: '', timedOut: false };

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

const TWO_PLAN = manualPlan(['src/app.ts', 'src/new-file.ts']).replace(
  '    manual: "checked by hand"\n',
  '    manual: "checked by hand"\n  - ac: 2\n    manual: "checked by hand"\n',
);
const CLEAN_PLAN = manualPlan(['src/app.ts', 'src/new-file.ts']);

/** Makes preflight pass: a lockfile, the three scripts, `gates_cwd`, and the model roles in the global config. */
function readyRepo(state: RunStateFixture, models?: CompleteModelsSection): void {
  writeFileSync(join(state.fx.repo.path, 'package-lock.json'), '');
  writeFileSync(
    join(state.fx.repo.path, 'package.json'),
    `${JSON.stringify({ name: 'example-frontend', private: true, scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' } }, null, 2)}\n`,
  );
  appendFileSync(repoYaml(state), 'gates_cwd: .\n');
  appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml(models)}\n`);
}

/** An approved plan, an unchanged ticket, a worktree and `awaiting_approval`, ready for `factory run`. */
function arrange(opts: ArrangeOptions): RunStateFixture {
  const state = runStateFixture();
  pointEnvAt(state);
  readyRepo(state, opts.models);
  if (opts.repoAppend !== undefined) appendFileSync(repoYaml(state), opts.repoAppend);
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), opts.plan);
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), opts.pack ?? PACK);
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
 * One runtime that plays `build`, then `review-1` to `review-4` (default `review-approve`) and `review-fix-1`
 * and `review-fix-2` (default `fix-ok`) from their own scenarios. Any other step id plays the build scenario.
 * `requests` is every start, in order.
 */
function byStep(state: RunStateFixture, steps: StepMap): ByStep {
  const build = state.scenarioRuntime(steps.build);
  const plays = new Map([
    ['review-1', state.scenarioRuntime(steps.review1 ?? 'review-approve')],
    ['review-2', state.scenarioRuntime(steps.review2 ?? 'review-approve')],
    ['review-3', state.scenarioRuntime(steps.review3 ?? 'review-approve')],
    ['review-4', state.scenarioRuntime(steps.review4 ?? 'review-approve')],
    ['review-fix-1', state.scenarioRuntime(steps.fix1 ?? 'fix-ok')],
    ['review-fix-2', state.scenarioRuntime(steps.fix2 ?? 'fix-ok')],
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

/** `factory run FE-123` with a passing install, playing `steps`; every gate command is answered by `scriptedGates` with a pass. */
async function run(state: RunStateFixture, steps: StepMap, afterGate?: (calls: readonly GateCall[]) => Promise<void>): Promise<RunOutcome> {
  const { runtime, requests } = byStep(state, steps);
  const { runner, calls } = scriptedGates(new Map());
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
    source: createRecordingTicketSource({ tickets: { 'FE-123': STORED_TICKET } }),
    runtime: () => runtime,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: async (gate, options) => {
      const ran = await runner(gate, options);
      await afterGate?.(calls);
      return ran;
    },
    cost: COST,
  });
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests, calls, host: codeHost };
}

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

/** The review check rows, oldest first. */
function reviewRows(state: RunStateFixture): ReviewRow[] {
  return state.rows("SELECT gate, item, ok, note FROM check_rows WHERE gate = 'review' ORDER BY id").map((stored) => ({
    gate: String(stored.gate),
    item: String(stored.item),
    ok: Number(stored.ok) === 1,
    note: stored.note === null ? null : String(stored.note),
  }));
}

const stepIds = (requests: readonly StepRequest[]): string[] => requests.map((request) => request.stepId);
const requestOf = (requests: readonly StepRequest[], stepId: string): StepRequest | undefined =>
  requests.find((request) => request.stepId === stepId);
const payloads = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((event) => JSON.parse(String(event.payload_json)));
const payloadStrings = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((event) => event.payload_json);
const reviewMd = (state: RunStateFixture): string => readFileSync(join(state.runFolder, 'runs', 'run-1', 'review.md'), 'utf8');
const attempts = (state: RunStateFixture, step: string): unknown[] =>
  state.rows('SELECT attempt, exit_reason FROM steps WHERE step = ? ORDER BY attempt', step);

describe('factory run review', () => {
  test('an approve with every criterion met moves to opening_pr and then passed', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, requests } = await run(state, { build: 'build-edit' });

    expectOpened(result);
    expect(state.status()).toBe('passed');
    expect(payloads(state, 'run_status').slice(-3)).toEqual([
      { from: 'verifying', to: 'reviewing' },
      { from: 'reviewing', to: 'opening_pr' },
      { from: 'opening_pr', to: 'passed' },
    ]);
    expect(payloads(state, 'run_stop')).toEqual([]);
    expect(stepIds(requests)).toEqual(['build', 'review-1']);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'report.md'))).toBe(true);
  });

  test('an approve with a blocking finding is overridden and the report names it', async () => {
    const state = arrange({ plan: TWO_PLAN, pack: TWO, repoAppend: PROTECT_README });

    const { result } = await run(state, { build: 'build-edit', review1: 'review-approve-blocking', fix1: 'scope-builder' });

    expectStop(result, {
      exit: 3,
      code: 'review_fix_breach',
      message: 'The review fix step for FE-123 stopped as breach. It changed README.md.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'review-fix-1', next: CHECK_NEXT });
    expect(payloadStrings(state, 'review')).toEqual([
      '{"verdict":"approve","outcome":"changes_requested","problems":["approve with a blocking finding","approve with ac-2 unmet"],"findings":[{"severity":"blocking","file":"src/app.ts","line":1,"text":"The heading is wrong"}]}',
    ]);
    expect(reviewMd(state)).toBe(
      '# Review\n\nVerdict: approve\nOutcome: changes_requested\n\n## Overridden\n\nOverridden: approve with a blocking finding\nOverridden: approve with ac-2 unmet\n\n## Criteria\n\n- ac-1: met\n- ac-2: unmet\n\n## Findings\n\n- [blocking] src/app.ts:1 The heading is wrong\n',
    );
    expect(reviewRows(state)).toEqual([
      { gate: 'review', item: 'ac-1', ok: true, note: null },
      { gate: 'review', item: 'ac-2', ok: false, note: 'unmet' },
    ]);
  });

  test('a finding without a file or line is inconsistent', async () => {
    const state = arrange({ plan: CLEAN_PLAN, repoAppend: PROTECT_README });

    await run(state, { build: 'build-edit', review1: 'review-no-line', fix1: 'scope-builder' });

    expect(payloadStrings(state, 'review')).toEqual([
      '{"verdict":"changes_requested","outcome":"changes_requested","problems":["finding 1 has no file and line"],"findings":[{"severity":"minor","text":"No line"}]}',
    ]);
    const lines = reviewMd(state).split('\n');
    expect(lines).toContain('Overridden: finding 1 has no file and line');
    expect(lines).toContain('- [minor] No line');
  });

  test('a review fix step that ends needs_human saves one stop that names resume', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result } = await run(state, { build: 'build-edit', review1: 'review-changes', fix1: 'fail' });

    expectStop(result, { exit: 1, code: 'review_fix_stopped', message: 'The review fix step for FE-123 stopped as needs_human.', nextCommand: STATUS });
    expect(payloads(state, 'run_stop')).toEqual([{ next: 'factory resume FE-123' }]);
  });

  test('changes requested sends the findings to the builder and the checks run again', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });

    const { result, requests, calls } = await run(state, {
      build: 'session-edit',
      review1: 'review-changes',
      fix1: 'fix-touch',
      review2: 'review-approve',
    });

    expectOpened(result);
    expect(stepIds(requests)).toEqual(['build', 'review-1', 'review-fix-1', 'review-2']);
    expect(requestOf(requests, 'review-fix-1')).toMatchObject({
      role: 'builder',
      model: 'gpt-5.3-codex-high',
      readOnly: false,
      resumeSessionId: 'session-example-1',
      prompt: `src/app.ts:1 [blocking] The heading is wrong\n${FIX_LINE}`,
    });
    expect(calls.map((call) => call.command)).toEqual([...DEFAULT_COMMANDS, ...DEFAULT_COMMANDS]);
    expect(state.rows("SELECT id FROM events WHERE type = 'verifier'")).toHaveLength(4);
    expect(
      state.rows("SELECT step, attempt, role, status, payload_json FROM events WHERE type = 'write_scope' AND step = 'review-verify-1'"),
    ).toEqual([{ step: 'review-verify-1', attempt: 1, role: 'verifier', status: 'ok', payload_json: '{"changes":[],"restored":[]}' }]);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch'), 'utf8')).toContain('export const app = 3');
    expect(payloads(state, 'loop')).toEqual([{ kind: 'review' }]);
  });

  test('a run killed during the gate re-check starts nothing more and opens no pull request', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });
    // The fourth gate call is the first one of the re-check after review-fix-1.
    const kill = async (calls: readonly GateCall[]): Promise<void> => {
      if (calls.length === 4) await killRun({ run: state.run, spawner: createFakeSpawner(), processTable: createFakeProcessTable() });
    };

    const { result, requests, calls, host } = await run(
      state,
      { build: 'session-edit', review1: 'review-changes', fix1: 'fix-touch', review2: 'review-approve' },
      kill,
    );

    expectStop(result, { exit: 1, code: 'run_killed', message: 'Run run-1 of FE-123 was killed, so nothing more was started.', nextCommand: STATUS });
    expect(state.status()).toBe('killed');
    expect(stepIds(requests)).toEqual(['build', 'review-1', 'review-fix-1']);
    expect(calls).toHaveLength(4);
    expect(host.calls).toEqual([]);
    expect(git(state.worktree, 'log', '--format=%s')).not.toContain('FE-123');
  });

  test('a third changes-requested round stops needs_human', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, requests } = await run(state, {
      build: 'build-edit',
      review1: 'review-changes',
      review2: 'review-changes',
      review3: 'review-changes',
    });

    expectStop(result, {
      exit: 1,
      code: 'review_failed',
      message: 'Review of FE-123 needs a human: 1 blocking finding.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'review-3', next: REVIEW_FAILED_NEXT });
    expect(state.status()).toBe('needs_human');
    expect(payloads(state, 'run_stop')).toEqual([{ next: REVIEW_FAILED_NEXT }]);
    const report = readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8');
    expect(report).toContain(`## Next action\n\n${REVIEW_FAILED_NEXT}\n`);
    expect(report).toContain('`review.md` (optional): present');
    expect(payloadStrings(state, 'loop')).toEqual(['{"kind":"review"}', '{"kind":"review"}']);
    expect(stepIds(requests)).toEqual(['build', 'review-1', 'review-fix-1', 'review-2', 'review-fix-2', 'review-3']);
    expect(stepIds(requests)).not.toContain('review-fix-3');
  });

  test('caps.A.fix_loops of 3 gives a refused review three review-fix steps', async () => {
    const state = arrange({ plan: CLEAN_PLAN });
    appendFileSync(join(state.fx.sb.home, 'config.yaml'), 'caps:\n  A:\n    fix_loops: 3\n');

    const { result, requests } = await run(state, {
      build: 'build-edit',
      review1: 'review-changes',
      review2: 'review-changes',
      review3: 'review-changes',
      review4: 'review-changes',
    });

    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result).errors[0]).toMatchObject({ code: 'review_failed', where: 'review-4' });
    expect(stepIds(requests)).toEqual(['build', 'review-1', 'review-fix-1', 'review-2', 'review-fix-2', 'review-3', 'review-fix-3', 'review-4']);
  });

  test('a reviewer that writes a file ends breach', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result } = await run(state, { build: 'build-edit', review1: 'review-writes' });

    expectStop(result, {
      exit: 3,
      code: 'review_breach',
      message: 'The review step for FE-123 stopped as breach. It changed src/app.ts.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'review-1', next: CHECK_NEXT });
    expect(state.status()).toBe('breach');
    const scope = state.rows("SELECT role, attempt, status, payload_json FROM events WHERE type = 'write_scope' AND step = 'review-1'");
    expect(scope).toMatchObject([{ role: 'reviewer', attempt: 1, status: 'breach' }]);
    expect(JSON.parse(String(scope[0]?.payload_json))).toMatchObject({ restored: ['src/app.ts'] });
    const checked = state
      .rows(
        "SELECT c.item, c.ok FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.type = 'write_scope' AND e.step = 'review-1' ORDER BY c.id",
      )
      .map((row) => ({ item: String(row.item), ok: Number(row.ok) === 1 }));
    expect(checked).toContainEqual({ item: 'src/app.ts', ok: false });
    expect(readFileSync(join(state.worktree, 'src', 'app.ts'), 'utf8')).toBe('export const app = 2;\n');
  });

  test('the reviewer step is read-only and uses the reviewer model', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { requests } = await run(state, { build: 'build-edit' });

    const request = requestOf(requests, 'review-1');
    expect(request).toMatchObject({ role: 'reviewer', model: 'claude-opus-5-5-high', readOnly: true });
    expect(request?.outputSchema).toEqual(REVIEW_OUTPUT_SCHEMA);
    expect(request?.prompt).toContain('Review only. Change no file.');
    expect(request?.prompt).toContain('ac-1: Example criteria Check: checked by hand');
    expect(request?.prompt).toContain(join(state.runFolder, 'runs', 'run-1', 'plan.md'));
    expect(request?.prompt).toContain(join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch'));
  });

  test('a reviewer model in the builder family starts review', async () => {
    const state = arrange({
      plan: CLEAN_PLAN,
      models: {
        ...DEFAULT_MODELS,
        reviewer: { cli: 'cursor-agent', model: 'gpt-5.3-codex-high', family: 'gpt' },
        filter: { cli: 'cursor-agent', model: 'claude-opus-5-5-high', family: 'claude' },
        visionJudge: { cli: null, model: 'gpt-5.3-codex-high', family: 'gpt' },
      },
    });

    const { result, requests } = await run(state, { build: 'build-edit' });

    expect(result.exitCode, result.stderr).not.toBe(2);
    expect(requestOf(requests, 'review-1')).toMatchObject({
      role: 'reviewer',
      model: 'gpt-5.3-codex-high',
      readOnly: true,
    });
  });

  test('malformed reviewer output twice stops needs_human', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result } = await run(state, { build: 'build-edit', review1: 'review-malformed' });

    expectStop(result, {
      exit: 1,
      code: 'review_stopped',
      message: 'The review step for FE-123 stopped as needs_human.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'review-1' });
    expect(state.status()).toBe('needs_human');
    expect(payloads(state, 'run_stop')).toEqual([{ next: 'factory resume FE-123' }]);
    expect(attempts(state, 'review-1')).toEqual([
      { attempt: 1, exit_reason: 'malformed' },
      { attempt: 2, exit_reason: 'schema_invalid' },
    ]);
  });

  test('review.md holds the verdict and the findings', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    await run(state, { build: 'build-edit' });

    expect(reviewMd(state)).toBe('# Review\n\nVerdict: approve\nOutcome: approve\n\n## Criteria\n\n- ac-1: met\n\n## Findings\n\n');
    expect(statSync(join(state.runFolder, 'runs', 'run-1', 'review.md')).mode & 0o777).toBe(0o600);
  });

  test('a review reply that is JSON but not a verdict stops needs_human', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, requests } = await run(state, { build: 'build-edit', review1: 'review-bad-shape' });

    expectStop(result, {
      exit: 1,
      code: 'review_stopped',
      message: 'The review step for FE-123 stopped as needs_human.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'review-1' });
    expect(attempts(state, 'review-1')).toEqual([
      { attempt: 1, exit_reason: 'malformed' },
      { attempt: 2, exit_reason: 'schema_invalid' },
    ]);
    const second = requests.filter((request) => request.stepId === 'review-1')[1];
    expect(second?.prompt).toContain(
      'Your previous reply could not be parsed: the review reply does not match the verdict schema\nReply again with valid JSON only.',
    );
  });

  test('a finished review stores the step, the attempt and the findings', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });

    const { result } = await run(state, {
      build: 'session-edit',
      review1: 'review-changes',
      fix1: 'fix-touch',
      review2: 'review-approve',
    });

    expectOpened(result);
    expect(state.rows("SELECT step, attempt, payload_json FROM events WHERE type = 'review' ORDER BY id")).toEqual([
      {
        step: 'review-1',
        attempt: 1,
        payload_json: '{"verdict":"changes_requested","outcome":"changes_requested","problems":[],"findings":[{"severity":"blocking","file":"src/app.ts","line":1,"text":"The heading is wrong"}]}',
      },
      {
        step: 'review-2',
        attempt: 1,
        payload_json: '{"verdict":"approve","outcome":"approve","problems":[],"findings":[]}',
      },
    ]);
  });
});
