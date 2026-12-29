import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { createStatusCommand } from '../../src/cli/status.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import type { RunInput } from '../../src/event-log/open.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';

const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\n  - src/app.ts\n  - src/new-file.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\n  - ac: 2\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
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
const STATUS = 'factory status FE-123';
const GATE_TIMEOUT_MS = 600000;
const FAILED_NEXT = 'Gate gates.test failed (exit 1). The run is needs_human. Verifiers, review and PR are not built yet.';
const DEFAULT_COMMANDS = ['npm run lint', 'npm run typecheck', 'npm test'];
const FIX_TAIL = 'Fix the failure. Change only allowed paths. Do not edit a frozen test.';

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

interface StepMap {
  build: string;
  fix1: string;
  fix2: string;
}

interface ArrangeOptions {
  run?: Partial<RunInput>;
}

interface StopExpect {
  exit: number;
  code: string;
  message: string;
  nextCommand: string;
}

interface StoredRow {
  gate: string;
  item: string;
  ok: boolean;
  note: string;
}

interface ScriptedGates {
  runner: (command: string, options: GateRunOptions) => Promise<ScriptedRun>;
  calls: GateCall[];
}

interface ByStep {
  runtime: WorkerRuntime;
  requests: StepRequest[];
}

interface RunOutcome {
  result: CliRun;
  requests: StepRequest[];
  calls: GateCall[];
}

const PASS: ScriptedRun = { exitCode: 0, output: '', timedOut: false };
const CLEAN: StepMap = { build: 'build-edit', fix1: 'fix-ok', fix2: 'fix-ok' };
const FAIL: ScriptedRun = { exitCode: 1, output: 'no', timedOut: false };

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
  const state = runStateFixture(opts.run === undefined ? {} : { run: opts.run });
  pointEnvAt(state);
  readyRepo(state);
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

/** One runtime that plays `build`, `fix-1` and `fix-2` from their own scenarios. `requests` is every start, in order. */
function byStep(state: RunStateFixture, scenarios: StepMap): ByStep {
  const build = state.scenarioRuntime(scenarios.build);
  const fix1 = state.scenarioRuntime(scenarios.fix1);
  const fix2 = state.scenarioRuntime(scenarios.fix2);
  const review = state.scenarioRuntime('review-approve');
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: build.runtime.id,
    capabilities: () => build.runtime.capabilities(),
    detectVersion: () => build.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      if (['review-1', 'review-2', 'review-3'].includes(request.stepId)) return review.runtime.start(request);
      if (request.stepId === 'fix-1') return fix1.runtime.start(request);
      if (request.stepId === 'fix-2') return fix2.runtime.start(request);
      return build.runtime.start(request);
    },
  };
  return { runtime, requests };
}

/** `factory run FE-123` with a passing install, playing `steps` and answering each gate command from `gates`. */
async function run(
  state: RunStateFixture,
  steps: StepMap,
  gates: ReadonlyMap<string, readonly ScriptedRun[]> = new Map(),
): Promise<RunOutcome> {
  const { runtime, requests } = byStep(state, steps);
  const { runner, calls } = scriptedGates(gates);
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
    gateRun: runner,
    cost: COST,
  });
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests, calls };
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

/** The gate check rows, oldest first. The write-scope rows are left out. */
function storedRows(state: RunStateFixture): StoredRow[] {
  return state.rows("SELECT gate, item, ok, note FROM check_rows WHERE gate IN ('lint', 'typecheck', 'test', 'build', 'e2e') ORDER BY id").map((row) => ({
    gate: String(row.gate),
    item: String(row.item),
    ok: Number(row.ok) === 1,
    note: String(row.note),
  }));
}

const okRow = (gate: string): StoredRow => ({ gate, item: `gates.${gate}`, ok: true, note: 'exit 0' });
const commandsOf = (calls: readonly GateCall[]): string[] => calls.map((call) => call.command);
const stepIds = (requests: readonly StepRequest[]): string[] => requests.map((request) => request.stepId);
const gateLog = (state: RunStateFixture, name: string): string => join(state.runFolder, 'runs', 'run-1', 'evidence', 'gates', name);
const payloads = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((row) => JSON.parse(String(row.payload_json)));

describe('factory run code gates', () => {
  test('configured gates that exit 0 store one ok row each and the run moves on', async () => {
    const state = arrange();

    const { result, requests, calls } = await run(state, CLEAN);

    expectOpened(result);
    expect(commandsOf(calls)).toEqual(DEFAULT_COMMANDS);
    for (const call of calls) {
      expect(call.cwd).toBe(state.worktree);
      expect(call.timeoutMs).toBe(GATE_TIMEOUT_MS);
    }
    expect(storedRows(state)).toEqual([okRow('lint'), okRow('typecheck'), okRow('test')]);
    const events = state.rows("SELECT status, payload_json FROM events WHERE type = 'gate' ORDER BY id");
    expect(events.map((event) => event.status)).toEqual(['ok', 'ok', 'ok']);
    expect(events.map((event) => event.payload_json)).toEqual([
      '{"command":"npm run lint","exit_code":0,"timed_out":false,"log_path":"runs/run-1/evidence/gates/lint-1.log"}',
      '{"command":"npm run typecheck","exit_code":0,"timed_out":false,"log_path":"runs/run-1/evidence/gates/typecheck-1.log"}',
      '{"command":"npm test","exit_code":0,"timed_out":false,"log_path":"runs/run-1/evidence/gates/test-1.log"}',
    ]);
    expect(readFileSync(gateLog(state, 'lint-1.log'), 'utf8')).toBe('');
    expect(
      state.rows("SELECT payload_json FROM events WHERE type = 'run_status' AND status = 'gating'").map((row) => JSON.parse(String(row.payload_json))),
    ).toEqual([{ from: 'building', to: 'gating' }]);
    expect(payloads(state, 'run_stop')).toEqual([]);
    expect(stepIds(requests)).toEqual(['build', 'review-1']);
  });

  test('unset build and e2e gates are not run', async () => {
    const state = arrange();

    const { calls } = await run(state, CLEAN);

    expect(commandsOf(calls)).toEqual(DEFAULT_COMMANDS);
    const items = storedRows(state).map((row) => row.item);
    expect(items).toEqual(['gates.lint', 'gates.typecheck', 'gates.test']);
    expect(items).not.toContain('gates.build');
    expect(items).not.toContain('gates.e2e');
  });

  test('a set build and e2e command runs after test', async () => {
    const state = arrange();
    writeFileSync(
      repoYaml(state),
      readFileSync(repoYaml(state), 'utf8').replace('  test: npm test\n', '  test: npm test\n  build: npm run build\n  e2e: npm run e2e\n'),
    );
    writeFileSync(
      join(state.fx.repo.path, 'package.json'),
      `${JSON.stringify({ name: 'example-frontend', private: true, scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run', build: 'tsc', e2e: 'echo e2e' } }, null, 2)}\n`,
    );

    const { calls } = await run(state, CLEAN);

    expect(commandsOf(calls)).toEqual(['npm run lint', 'npm run typecheck', 'npm test', 'npm run build', 'npm run e2e']);
    expect(storedRows(state)).toEqual(['lint', 'typecheck', 'test', 'build', 'e2e'].map(okRow));
  });

  test('a failing test gate sends its output to the fix step and is rerun', async () => {
    const state = arrange();
    const steps: StepMap = { build: 'session-edit', fix1: 'fix-ok', fix2: 'fix-ok' };

    const { requests, calls } = await run(state, steps, new Map([['npm test', [{ exitCode: 1, output: 'FAIL src/add.ts', timedOut: false }]]]));

    expect(requests[1]).toMatchObject({
      stepId: 'fix-1',
      role: 'builder',
      model: 'gpt-5.3-codex-high',
      resumeSessionId: 'session-example-1',
      prompt: `Gate gates.test failed.\nReason: exit 1.\nOutput:\nFAIL src/add.ts\n${FIX_TAIL}`,
    });
    expect(commandsOf(calls).filter((command) => command === 'npm test')).toHaveLength(2);
    expect(storedRows(state).filter((row) => row.gate === 'test').at(-1)?.ok).toBe(true);
  });

  test('a third test failure stops needs_human and names the check', async () => {
    const state = arrange();

    const { result, requests } = await run(state, CLEAN, new Map([['npm test', [FAIL, FAIL, FAIL]]]));

    expectStop(result, {
      exit: 1,
      code: 'gates_failed',
      message: 'Gates for FE-123 failed on gates.test: exit 1.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'gates.test', next: FAILED_NEXT });
    expect(state.status()).toBe('needs_human');
    expect(payloads(state, 'run_stop')).toEqual([{ next: FAILED_NEXT }]);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).toContain(`## Next action\n\n${FAILED_NEXT}\n`);
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'loop' ORDER BY id").map((row) => row.payload_json)).toEqual([
      '{"kind":"fix"}',
      '{"kind":"fix"}',
    ]);
    expect(stepIds(requests)).toEqual(['build', 'fix-1', 'fix-2']);
    expect(state.rows("SELECT status FROM events WHERE status IN ('verifying', 'reviewing', 'opening_pr', 'passed')")).toEqual([]);
  });

  test('caps.A.fix_loops of 3 allows fix-3, which continues the session of fix-2', async () => {
    const state = arrange();
    appendFileSync(join(state.fx.sb.home, 'config.yaml'), 'caps:\n  A:\n    fix_loops: 3\n');
    const steps: StepMap = { build: 'session-edit', fix1: 'fix-ok', fix2: 'session-fix' };

    const { result, requests } = await run(state, steps, new Map([['npm test', [FAIL, FAIL, FAIL]]]));

    expectOpened(result);
    expect(stepIds(requests)).toEqual(['build', 'fix-1', 'fix-2', 'fix-3', 'review-1']);
    expect(requests[2]?.resumeSessionId).toBe('session-example-1');
    expect(requests[3]?.resumeSessionId).toBe('session-example-2');
  });

  test('caps.A.fix_loops of 0 stops at the first failed gate with no fix step', async () => {
    const state = arrange();
    appendFileSync(join(state.fx.sb.home, 'config.yaml'), 'caps:\n  A:\n    fix_loops: 0\n');

    const { result, requests } = await run(state, CLEAN, new Map([['npm test', [FAIL]]]));

    expectStop(result, { exit: 1, code: 'gates_failed', message: 'Gates for FE-123 failed on gates.test: exit 1.', nextCommand: STATUS });
    expect(stepIds(requests)).toEqual(['build']);
    expect(state.status()).toBe('needs_human');
    expect(payloads(state, 'loop')).toEqual([]);
  });

  test('a gate that fails twice then passes records two fix loops and moves on to verifying', async () => {
    const state = arrange();

    const { result } = await run(state, CLEAN, new Map([['npm test', [FAIL, FAIL]]]));

    expect(state.rows("SELECT payload_json FROM events WHERE type = 'loop' ORDER BY id").map((row) => row.payload_json)).toEqual([
      '{"kind":"fix"}',
      '{"kind":"fix"}',
    ]);
    expect(payloads(state, 'run_status')).toContainEqual({ from: 'gating', to: 'verifying' });
    expectOpened(result);
  });

  test('a fix that passes on the next round keeps both rows and rewrites the diff', async () => {
    const state = arrange();
    const steps: StepMap = { build: 'build-edit', fix1: 'fix-touch', fix2: 'fix-ok' };

    const { result, requests, calls } = await run(state, steps, new Map([['npm test', [FAIL]]]));

    expect(storedRows(state)).toEqual([
      okRow('lint'),
      okRow('typecheck'),
      { gate: 'test', item: 'gates.test', ok: false, note: 'exit 1' },
      okRow('lint'),
      okRow('typecheck'),
      okRow('test'),
    ]);
    expect(commandsOf(calls)).toEqual([...DEFAULT_COMMANDS, ...DEFAULT_COMMANDS]);
    expect(stepIds(requests)).toEqual(['build', 'fix-1', 'review-1']);
    expectOpened(result);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch'), 'utf8')).toContain('export const app = 3');
  });

  test('gate output with a token-shaped literal is redacted in the log and the prompt', async () => {
    const state = arrange();
    const steps: StepMap = { build: 'session-id', fix1: 'fix-ok', fix2: 'fix-ok' };
    const failed: ScriptedRun = { exitCode: 1, output: 'kept ghp_EXAMPLE1234567890', timedOut: false };

    const { requests } = await run(state, steps, new Map([['npm test', [failed, PASS]]]));

    expect(readFileSync(gateLog(state, 'test-1.log'), 'utf8')).toBe('kept [REDACTED]');
    const prompt = requests[1]?.prompt ?? '';
    expect(prompt).toContain('kept');
    expect(prompt).toContain('[REDACTED]');
    expect(prompt).not.toContain('ghp_EXAMPLE1234567890');
  });

  test('a fix step that ends needs_human is resumed, says factory status', async () => {
    const state = arrange();

    const { result } = await run(state, { build: 'build-edit', fix1: 'fail', fix2: 'fix-ok' }, new Map([['npm test', [FAIL]]]));

    expectStop(result, { exit: 1, code: 'fix_stopped', message: 'The fix step for FE-123 stopped as needs_human.', nextCommand: STATUS });
    expect(payloads(state, 'run_stop')).toEqual([{ next: 'factory resume FE-123' }]);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).toContain('## Next action\n\nfactory resume FE-123\n');
    const status = await runCapture(['status', 'FE-123', '--json'], {
      cwd: state.fx.repo.path,
      commands: { status: createStatusCommand({ deps: state.fx.deps, processTable: createFakeProcessTable() }) },
    });
    expect(parseEnvelope(status).data).toMatchObject({ rows: [{ status: 'needs_human', next: 'factory resume FE-123' }] });
  });

  test('a fix step that passes the dollar cap stops budget', async () => {
    const state = arrange({ run: { cap_usd_effective: 1.5 } });
    const steps: StepMap = { build: 'build-edit', fix1: 'fix-cost', fix2: 'fix-ok' };

    const { result, requests } = await run(state, steps, new Map([['npm test', [FAIL, FAIL]]]));

    expectStop(result, {
      exit: 1,
      code: 'fix_stopped',
      message: 'The fix step for FE-123 stopped as budget.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'fix-1', next: 'Check the run with `factory status FE-123`.' });
    expect(state.status()).toBe('budget');
    expect(payloads(state, 'run_stop')).toEqual([expect.objectContaining({ next: expect.stringContaining("factory resume FE-123 --cap '+$2'") })]);
    expect(stepIds(requests)).toEqual(['build', 'fix-1']);
    // A resume does not run the finished fix again, so its diff must be saved already.
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch'), 'utf8')).toContain('export const app = 3');
    expect(existsSync(state.worktree)).toBe(true);
  });

  test('a gate the runner reports as timed out fails with timeout in the note', async () => {
    const state = arrange();
    const timedOut: ScriptedRun = { exitCode: null, output: '', timedOut: true };

    const { requests, calls } = await run(state, CLEAN, new Map([['npm test', [timedOut, PASS]]]));

    expect(storedRows(state).find((row) => row.gate === 'test')).toEqual({
      gate: 'test',
      item: 'gates.test',
      ok: false,
      note: 'timeout after 600000 ms',
    });
    expect(requests[1]?.prompt).toContain('Reason: timeout after 600000 ms.');
    expect(calls.find((call) => call.command === 'npm test')?.timeoutMs).toBe(GATE_TIMEOUT_MS);
  });

  test('a long failure output is cut to the last 8000 characters in the fix prompt', async () => {
    const state = arrange();
    const long: ScriptedRun = { exitCode: 1, output: `HEAD${'x'.repeat(8000)}`, timedOut: false };

    const { requests } = await run(state, CLEAN, new Map([['npm test', [long, PASS]]]));

    const prompt = requests[1]?.prompt ?? '';
    expect(prompt).toContain('[earlier output cut; last 8000 characters follow]\n');
    expect(prompt).toContain('x'.repeat(8000));
    expect(prompt).not.toContain('HEAD');
  });
});
