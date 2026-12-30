import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createFakeBrowserDriver, type BrowserDriver } from '../../src/ports/browser-session.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { createFakeUiBrowser, type UiPorts } from '../../src/ports/ui-browser.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { plantReport, writePlantedReport } from '../support/junit-report.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { pngOf } from '../support/png.js';
import { git, gitSucceeds } from '../support/work-repo.js';

const PACK = '{"criteria":[{"ac":1,"text":"Example criteria"}],"protected_globs":[]}\n';
const FROZEN_PACK =
  '{"criteria":[{"ac":1,"text":"First criterion"},{"ac":2,"text":"Second criterion"}],"protected_globs":[]}\n';
const FROZEN_PLAN =
  '---\nallowed_paths:\n  - src/app.ts\n  - src/new-file.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/a.test.ts::first criterion"\n  - ac: 2\n    test: "test/b.test.ts::second criterion"\nopen_questions: []\n---\n\n# Plan\n\nTwo criteria.\n';
const SPLIT_PACK =
  '{"criteria":[{"ac":1,"text":"First criterion"},{"ac":3,"text":"Third criterion"}],"protected_globs":[]}\n';
const SPLIT_PLAN =
  '---\nallowed_paths:\n  - src/app.ts\n  - src/new-file.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/a.test.ts::first criterion"\n  - ac: 3\n    test: "test/b.test.ts::second criterion"\nopen_questions: []\n---\n\n# Plan\n\nTwo criteria.\n';
const NO_REPORT = 'not verified per test: no test report';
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
const FIX_LINE = 'Fix the failure. Change only allowed paths. Do not edit a frozen test.';
const DEFAULT_COMMANDS = ['npm run lint', 'npm run typecheck', 'npm test'];
const OUTSIDE = 'outside allowed_paths';
const FROZEN_CHANGED = 'test/a.test.ts changed since it was frozen';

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
  writeTests?: string;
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
}

interface RunOptions {
  ui?: UiPorts;
  pages?: Pick<BrowserDriver, 'hasVideo'>;
  /** Called with the command and the cwd just before the scripted gate answers. */
  beforeGate?: (command: string, cwd: string) => void;
}

interface RunOutcome {
  result: CliRun;
  requests: StepRequest[];
  calls: GateCall[];
  /** The bodies of the draft pull requests that were opened. */
  bodies: string[];
}

interface StopExpect {
  exit: number;
  code: string;
  message: string;
  nextCommand: string;
}

interface VerifierRow {
  gate: string;
  item: string;
  ok: boolean;
  note: string | null;
}

const PASS: ScriptedRun = { exitCode: 0, output: '', timedOut: false };
const NAMED_REPORT = '<testsuites><testcase name="first criterion" file="test/a.test.ts"/><testcase name="second criterion" file="test/b.test.ts"/></testsuites>';
const UNRELATED_REPORT = `${NAMED_REPORT.slice(0, -'</testsuites>'.length)}<testcase name="unrelated" file="test/other.test.ts"><failure message="no"/></testcase></testsuites>`;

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

/** Points this run's test gate at a JUnit file in the worktree, so a test AC can be checked by name. */
function enableReport(state: RunStateFixture, xml: string): void {
  const path = repoYaml(state);
  writeFileSync(path, readFileSync(path, 'utf8').replace('  test: npm test\n', '  test: npm test\n  test_report: reports/junit.xml\n'));
  // The report is evidence for the gate, not a plan change. Git exclude keeps it out of plan conformance.
  const exclude = git(state.worktree, 'rev-parse', '--git-path', 'info/exclude');
  const excludePath = exclude.startsWith('/') ? exclude : join(state.worktree, exclude);
  mkdirSync(dirname(excludePath), { recursive: true });
  appendFileSync(excludePath, 'reports/\n');
  plantReport(state.worktree, xml);
}

/** A plan with one manual check for criterion 1 and the given path lists. */
function manualPlan(allowed: readonly string[], deny: readonly string[] = []): string {
  const list = (key: string, items: readonly string[]): string =>
    items.length === 0 ? `${key}: []\n` : `${key}:\n${items.map((item) => `  - ${item}\n`).join('')}`;
  return `---\n${list('allowed_paths', allowed)}${list('deny_paths', deny)}ac_checks:\n  - ac: 1\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n`;
}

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
 * One runtime that plays `build`, `write_tests` (when set), `verify-fix-1` and `verify-fix-2` from their own
 * scenarios, and `explore-1` finds criterion 1 broken. Any other step id plays the build scenario. `requests` is every start, in order.
 */
function byStep(state: RunStateFixture, steps: StepMap): ByStep {
  const build = state.scenarioRuntime(steps.build);
  const tests = steps.writeTests === undefined ? undefined : state.scenarioRuntime(steps.writeTests);
  const fix1 = state.scenarioRuntime(steps.fix1 ?? 'fix-ok');
  const fix2 = state.scenarioRuntime(steps.fix2 ?? 'fix-ok');
  const review = state.scenarioRuntime('review-approve');
  const explore = state.scenarioRuntime('explore-broken');
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: build.runtime.id,
    capabilities: () => build.runtime.capabilities(),
    detectVersion: () => build.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      if (['review-1', 'review-2', 'review-3'].includes(request.stepId)) return review.runtime.start(request);
      if (request.stepId === 'explore-1') return explore.runtime.start(request);
      if (request.stepId === 'write_tests' && tests !== undefined) return tests.runtime.start(request);
      if (request.stepId === 'verify-fix-1') return fix1.runtime.start(request);
      if (request.stepId === 'verify-fix-2') return fix2.runtime.start(request);
      return build.runtime.start(request);
    },
  };
  return { runtime, requests };
}

/** `factory run FE-123` with a passing install, playing `steps`; every gate command is answered by `scriptedGates` with a pass. */
async function run(state: RunStateFixture, steps: StepMap, opts: RunOptions = {}): Promise<RunOutcome> {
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
    gateRun: (gateCommand, options) => {
      opts.beforeGate?.(gateCommand, options.cwd);
      writePlantedReport(options.cwd);
      return runner(gateCommand, options);
    },
    cost: COST,
    ui: opts.ui ?? { spawner: createFakeSpawner(), browser: createFakeUiBrowser(), pages: createFakeBrowserDriver() },
    pages: opts.pages,
  });
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  const bodies = codeHost.calls.flatMap((call) => (call.method === 'openDraftPr' ? [(call.args as { body: string }).body] : []));
  return { result, requests, calls, bodies };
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

/** The verifier check rows, oldest first. */
function verifierRows(state: RunStateFixture): VerifierRow[] {
  return state.rows("SELECT gate, item, ok, note FROM check_rows WHERE gate IN ('plan_conformance', 'ac_check') ORDER BY id").map((stored) => ({
    gate: String(stored.gate),
    item: String(stored.item),
    ok: Number(stored.ok) === 1,
    note: stored.note === null ? null : String(stored.note),
  }));
}

const checkRow = (gate: string, item: string, ok: boolean, note: string | null = null): VerifierRow => ({ gate, item, ok, note });
const stepIds = (requests: readonly StepRequest[]): string[] => requests.map((request) => request.stepId);
const promptOf = (requests: readonly StepRequest[], stepId: string): string | undefined =>
  requests.find((request) => request.stepId === stepId)?.prompt;
const payloads = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((event) => JSON.parse(String(event.payload_json)));

const CLEAN_ROWS: VerifierRow[] = [
  checkRow('plan_conformance', 'src/app.ts', true),
  checkRow('plan_conformance', 'src/new-file.ts', true),
  checkRow('ac_check', 'ac-1', true, 'manual check'),
];
const CLEAN_PLAN = manualPlan(['src/app.ts', 'src/new-file.ts']);

describe('factory run verifiers', () => {
  test('a diff inside allowed paths stores an ok row per file', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result } = await run(state, { build: 'build-edit' });

    expectOpened(result);
    expect(verifierRows(state)).toEqual(CLEAN_ROWS);
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'verifier' ORDER BY id").map((event) => event.payload_json)).toEqual([
      '{"verifier":"plan_conformance","status":"pass"}',
      '{"verifier":"ac_check","status":"pass"}',
    ]);
  });

  test('a file outside allowed paths fails and the builder is told its name', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });

    const { requests } = await run(state, { build: 'build-edit' });

    expect(verifierRows(state).slice(0, 2)).toEqual([
      checkRow('plan_conformance', 'src/app.ts', true),
      checkRow('plan_conformance', 'src/new-file.ts', false, OUTSIDE),
    ]);
    expect(promptOf(requests, 'verify-fix-1')).toBe(`Verifier plan_conformance failed.\nsrc/new-file.ts: ${OUTSIDE}\n${FIX_LINE}`);
  });

  test('a verify fix step that ends needs_human saves one stop that names resume', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });

    const { result } = await run(state, { build: 'build-edit', fix1: 'fail' });

    expectStop(result, { exit: 1, code: 'verify_fix_stopped', message: 'The verify fix step for FE-123 stopped as needs_human.', nextCommand: STATUS });
    expect(payloads(state, 'run_stop')).toEqual([{ next: 'factory resume FE-123' }]);
  });

  test('a file in deny_paths fails', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts', 'src/new-file.ts'], ['src/new-file.ts']) });

    await run(state, { build: 'build-edit' });

    expect(verifierRows(state).slice(0, 2)).toEqual([
      checkRow('plan_conformance', 'src/app.ts', true),
      checkRow('plan_conformance', 'src/new-file.ts', false, 'in deny_paths'),
    ]);
  });

  test('a build that changes nothing fails plan conformance', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });

    const { requests } = await run(state, { build: 'session-id' });

    expect(state.rows("SELECT status, payload_json FROM events WHERE type = 'verifier' ORDER BY id")[0]).toEqual({
      status: 'failed',
      payload_json: '{"verifier":"plan_conformance","status":"inspected_nothing"}',
    });
    expect(verifierRows(state).filter((checked) => checked.gate === 'plan_conformance')).toEqual([]);
    expect(promptOf(requests, 'verify-fix-1')).toBe(`Verifier plan_conformance failed.\ninspected_nothing\n${FIX_LINE}`);
  });

  test('a frozen test edited after freezing fails and names the test', async () => {
    const state = arrange({ plan: FROZEN_PLAN, pack: FROZEN_PACK });
    enableReport(state, NAMED_REPORT);

    const { requests } = await run(
      state,
      { writeTests: 'tests-both', build: 'build-edit' },
      {
        beforeGate: (command, cwd) => {
          if (command === 'npm test') writeFileSync(join(cwd, 'test', 'a.test.ts'), '// first criterion test\n// edited\n');
        },
      },
    );

    const checked = verifierRows(state).filter((entry) => entry.gate === 'ac_check');
    expect(checked.slice(0, 2)).toEqual([checkRow('ac_check', 'ac-1', false, FROZEN_CHANGED), checkRow('ac_check', 'ac-2', true)]);
    expect(promptOf(requests, 'verify-fix-1')).toBe(`Verifier ac_check failed.\nac-1: ${FROZEN_CHANGED}\n${FIX_LINE}`);
  });

  test('a passing command with an unrelated failed testcase leaves that ac ok', async () => {
    const state = arrange({ plan: FROZEN_PLAN, pack: FROZEN_PACK });
    enableReport(state, UNRELATED_REPORT);

    const { result } = await run(state, { writeTests: 'tests-both', build: 'build-edit' });

    expectOpened(result);
    expect(verifierRows(state).filter((entry) => entry.gate === 'ac_check')).toEqual([
      checkRow('ac_check', 'ac-1', true),
      checkRow('ac_check', 'ac-2', true),
    ]);
  });

  test('a test ac with no report fails verification', async () => {
    const state = arrange({ plan: FROZEN_PLAN, pack: FROZEN_PACK });
    const next = 'The repo config has no gates.test_report, so test acceptance criteria cannot be checked. Set gates.test_report to the JUnit report path, then factory resume FE-123.';

    const { result, requests } = await run(state, { writeTests: 'tests-both', build: 'build-edit' });

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: 'The repo config for FE-123 has no gates.test_report, so test acceptance criteria cannot be checked.',
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'gates.test_report', next });
    expect(state.status()).toBe('needs_human');
    expect(stepIds(requests)).toEqual(['write_tests', 'build']);
    expect(state.rows("SELECT id FROM events WHERE type = 'loop'")).toEqual([]);
  });

  test('all ok rows move the run to reviewing and then to passed', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    const { result, requests } = await run(state, { build: 'build-edit' });

    expectOpened(result);
    expect(payloads(state, 'run_status').slice(-3)).toEqual([
      { from: 'verifying', to: 'reviewing' },
      { from: 'reviewing', to: 'opening_pr' },
      { from: 'opening_pr', to: 'passed' },
    ]);
    expect(payloads(state, 'run_stop')).toEqual([]);
    expect(stepIds(requests)).not.toContain('verify-fix-1');
  });

  test('a third verifier failure stops needs_human and names the check', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });
    const next = `Check plan_conformance failed (src/new-file.ts: ${OUTSIDE}). The run is needs_human. Review and PR are not built yet.`;

    const { result, requests } = await run(state, { build: 'build-edit' });

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: `Verifiers for FE-123 failed on plan_conformance: src/new-file.ts: ${OUTSIDE}.`,
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'plan_conformance', next });
    expect(state.status()).toBe('needs_human');
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).toContain(`## Next action\n\n${next}\n`);
    expect(state.rows("SELECT payload_json FROM events WHERE type = 'loop' ORDER BY id").map((event) => event.payload_json)).toEqual([
      '{"kind":"verify_fail"}',
      '{"kind":"verify_fail"}',
    ]);
    expect(stepIds(requests)).toEqual(['build', 'verify-fix-1', 'verify-fix-2']);
    expect(payloads(state, 'run_status')).not.toContainEqual({ from: 'verifying', to: 'reviewing' });
  });

  test('caps.A.fix_loops of 3 gives a failing verifier three verify-fix steps', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });
    appendFileSync(join(state.fx.sb.home, 'config.yaml'), 'caps:\n  A:\n    fix_loops: 3\n');

    const { result, requests } = await run(state, { build: 'build-edit' });

    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result).errors[0]).toMatchObject({ code: 'verify_failed' });
    expect(stepIds(requests)).toEqual(['build', 'verify-fix-1', 'verify-fix-2', 'verify-fix-3']);
  });

  test('a verifier round stores its rows and changes no file', async () => {
    const state = arrange({ plan: CLEAN_PLAN });

    await run(state, { build: 'build-edit' });

    expect(verifierRows(state)).toEqual(CLEAN_ROWS);
    expect(
      state.rows("SELECT step, attempt, role, status, payload_json FROM events WHERE type = 'write_scope' AND step = 'verify-1'"),
    ).toEqual([{ step: 'verify-1', attempt: 1, role: 'verifier', status: 'ok', payload_json: '{"changes":[],"restored":[]}' }]);
    expect(readFileSync(join(state.worktree, 'src', 'app.ts'), 'utf8')).toBe('export const app = 2;\n');
  });

  test('a verify fix that removes the out-of-plan file passes and rewrites the diff', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });

    const { result, requests, calls } = await run(state, { build: 'build-edit', fix1: 'verify-drop' });

    expectOpened(result);
    expect(stepIds(requests)).toEqual(['build', 'verify-fix-1', 'review-1']);
    expect(calls.map((call) => call.command)).toEqual([...DEFAULT_COMMANDS, ...DEFAULT_COMMANDS]);
    const diff = readFileSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch'), 'utf8');
    expect(diff).toContain('src/app.ts');
    expect(diff).not.toContain('src/new-file.ts');
  });

  test('a stop names both failing acceptance criteria', async () => {
    const state = arrange({ plan: SPLIT_PLAN, pack: SPLIT_PACK });
    enableReport(state, NAMED_REPORT);
    unlinkSync(join(state.worktree, 'reports', 'next.xml'));
    const reason = `ac-1: ${NO_REPORT}; ac-3: ${NO_REPORT}`;
    const next = `Check ac_check failed (${reason}). The run is needs_human. Review and PR are not built yet.`;

    const { result, requests } = await run(state, { writeTests: 'tests-both', build: 'build-edit' });

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: `Verifiers for FE-123 failed on ac_check: ${reason}.`,
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'ac_check', next });
    expect(stepIds(requests)).toEqual(['write_tests', 'build', 'verify-fix-1', 'verify-fix-2']);
  });

  test('a stop names both paths when plan conformance fails for two files', async () => {
    const state = arrange({ plan: manualPlan(['src/app.ts']) });
    const reason = `src/new-file.ts: ${OUTSIDE}; src/other.ts: ${OUTSIDE}`;
    const next = `Check plan_conformance failed (${reason}). The run is needs_human. Review and PR are not built yet.`;

    const { result } = await run(state, { build: 'build-two-outside' });

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: `Verifiers for FE-123 failed on plan_conformance: ${reason}.`,
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'plan_conformance', next });
  });

  test('a stop names only the one failing acceptance criterion', async () => {
    const state = arrange({ plan: FROZEN_PLAN, pack: FROZEN_PACK });
    enableReport(state, NAMED_REPORT);
    const reason = `ac-1: ${FROZEN_CHANGED}`;
    const next = `Check ac_check failed (${reason}). The run is needs_human. Review and PR are not built yet.`;

    const { result } = await run(
      state,
      { writeTests: 'tests-both', build: 'build-edit' },
      {
        beforeGate: (command, cwd) => {
          if (command === 'npm test') writeFileSync(join(cwd, 'test', 'a.test.ts'), '// first criterion test\n// edited\n');
        },
      },
    );

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: `Verifiers for FE-123 failed on ac_check: ${reason}.`,
      nextCommand: STATUS,
    });
    expect(parseEnvelope(result).errors[0]).toMatchObject({ where: 'ac_check', next });
    expect(parseEnvelope(result).errors[0]?.message).not.toContain('ac-3');
  });

  test('a configured report that is not written still spends the verify-fix loops', async () => {
    const state = arrange({ plan: FROZEN_PLAN, pack: FROZEN_PACK });
    enableReport(state, NAMED_REPORT);
    unlinkSync(join(state.worktree, 'reports', 'next.xml'));

    const { requests } = await run(state, { writeTests: 'tests-both', build: 'build-edit' });

    expect(stepIds(requests)).toEqual(['write_tests', 'build', 'verify-fix-1', 'verify-fix-2']);
    expect(state.status()).toBe('needs_human');
  });
});

const UI_YAML =
  'ui:\n  dev_server: npm run dev\n  url: http://127.0.0.1:5173\n  port: 5173\n  viewports:\n    - { name: phone, width: 40, height: 40 }\n';
const BLANK = pngOf(40, 40, () => [255, 255, 255, 255]);
/** The heading is black: 30 of the 100 pixels of `row-1-col-1`. */
const WRONG_HEADING = pngOf(40, 40, (x, y) => (x < 10 && y < 3 ? [0, 0, 0, 255] : [255, 255, 255, 255]));

/** An approved run with what `factory plan --mockup` leaves behind: the copy in the run folder and its entry in `ticket.json`. */
function arrangeMockup(yaml: string): { state: RunStateFixture; shot: string } {
  const state = arrange({ plan: CLEAN_PLAN });
  appendFileSync(repoYaml(state), yaml);
  const runDir = join(state.runFolder, 'runs', 'run-1');
  const copy = join(runDir, 'context', 'mockup.png');
  writeFileSync(copy, BLANK);
  const mockup = { path: copy, sha256: createHash('sha256').update(BLANK).digest('hex'), width: 40, height: 40, viewport: 'phone' };
  writeFileSync(
    join(runDir, 'ticket.json'),
    JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST }, mockup }),
  );
  return { state, shot: join(runDir, 'verify', 'ui-verify-1.png') };
}

describe('factory run UI capture', () => {
  test('a missing ffmpeg is named in the message and the run still passes', async () => {
    const { state } = arrangeMockup(UI_YAML);
    const browser = createFakeUiBrowser({ write: (path) => writeFileSync(path, BLANK) });
    const pages = createFakeBrowserDriver({ ffmpeg: false });

    const { result } = await run(state, { build: 'build-edit' }, { ui: { spawner: createFakeSpawner({ open: true }), browser, pages }, pages });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result).message).toContain('npx playwright-core install ffmpeg');
    expect(parseEnvelope(result).message).toContain(OPENED);
  });

  test('starts the dev server on ui.port, writes one screenshot at the mockup size, stops the server and passes the same image', async () => {
    const { state, shot } = arrangeMockup(UI_YAML);
    const spawner = createFakeSpawner({ open: true });
    const browser = createFakeUiBrowser({ write: (path) => writeFileSync(path, BLANK) });

    const { result, requests, bodies } = await run(state, { build: 'build-edit' }, { ui: { spawner, browser, pages: createFakeBrowserDriver() } });

    expectOpened(result);
    expect(spawner.requests[0]).toEqual({ command: 'sh', args: ['-c', 'npm run dev'], cwd: state.worktree, env: { PORT: '5173', PWD: state.worktree } });
    expect(browser.screenshots).toEqual([{ url: 'http://127.0.0.1:5173', width: 40, height: 40, path: shot }]);
    // The same image passes, nothing asked a vision model, and the pull request names both images (FAC-248).
    expect(payloads(state, 'verifier').at(-1)).toEqual({ verifier: 'mockup', status: 'pass', screenshot: 'verify/ui-verify-1.png', vision: 'not run' });
    expect(state.rows("SELECT COUNT(*) AS n, SUM(ok) AS ok FROM check_rows WHERE gate = 'mockup'")).toEqual([{ n: 16, ok: 16 }]);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).toContain('\nmockup-vs-UI: pass, vision: not run\n');
    expect(bodies[0]).toContain(
      '## UI screenshots\n\n- Approved mockup: `runs/run-1/verify/mockup.png`\n- UI: `runs/run-1/verify/ui-verify-1.png`\n- mockup-vs-UI: pass, vision: not run\n',
    );
    expect(spawner.kills[0]).toEqual({ pid: 1000, startTime: 'start of 1000' });
    expect(state.rows('SELECT step, ended_at IS NULL AS open FROM processes WHERE pid = 1000')).toEqual([{ step: 'verify-1', open: 0 }]);
    // The explorer runs between the approval and the draft, and a broken criterion stops nothing (FAC-309).
    expect(stepIds(requests)).toEqual(['build', 'review-1', 'explore-1']);
    expect(state.rows("SELECT type, status FROM events WHERE type IN ('review', 'explorer', 'draft_pr') ORDER BY id")).toEqual([
      { type: 'review', status: 'ok' },
      { type: 'explorer', status: 'ok' },
      { type: 'draft_pr', status: null },
    ]);
    expect(state.rows("SELECT item, ok, note FROM check_rows WHERE gate = 'explorer'")).toEqual([
      { item: 'ac-1', ok: 0, note: 'broken: the list stays empty' },
    ]);
  });

  test('a heading that differs goes back to the builder twice and then stops, although the vision judge passes it (FAC-248)', async () => {
    const { state } = arrangeMockup(UI_YAML);
    const dir = join(state.runFolder, 'runs', 'run-1', 'verify');
    const note = '30.00% of the pixels differ, the limit is 2% (x 0, y 0, 10x10)';
    const ui: UiPorts = {
      spawner: createFakeSpawner({ open: true }),
      browser: createFakeUiBrowser({ write: (path) => writeFileSync(path, WRONG_HEADING) }),
      pages: createFakeBrowserDriver(),
      judge: ({ regions }) => Promise.resolve(regions.map(({ region }) => ({ region, ok: true, note: 'same' }))),
    };

    const { result, requests, bodies } = await run(state, { build: 'build-edit' }, { ui });

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: `Verifiers for FE-123 failed on mockup: row-1-col-1: ${note}.`,
      nextCommand: STATUS,
    });
    expect(state.status()).toBe('needs_human');
    expect(bodies).toEqual([]);
    expect(stepIds(requests)).toEqual(['build', 'verify-fix-1', 'verify-fix-2']);
    expect(promptOf(requests, 'verify-fix-1')).toBe(
      [
        'Verifier mockup failed.',
        `row-1-col-1: ${note}`,
        'Output:',
        `Approved mockup: ${join(dir, 'mockup.png')}`,
        `Screenshot of the UI: ${join(dir, 'ui-verify-1.png')}`,
        `Differing pixels in red: ${join(dir, 'diff-verify-1.png')}`,
        `Regions: ${join(dir, 'regions-verify-1.json')}`,
        FIX_LINE,
      ].join('\n'),
    );
    expect(readFileSync(join(dir, 'mockup.png'))).toEqual(BLANK);
    expect(readFileSync(join(dir, 'ui-verify-1.png'))).toEqual(WRONG_HEADING);
    expect(readFileSync(join(dir, 'diff-verify-1.png')).subarray(1, 4).toString()).toBe('PNG');
    const stored = JSON.parse(readFileSync(join(dir, 'regions-verify-1.json'), 'utf8')) as { vision: string; regions: unknown[] };
    expect(stored.vision).toBe('run');
    expect(stored.regions[0]).toMatchObject({ region: 'row-1-col-1', diff_percent: 30, ok: false, note });
  });

  test('a taken port stops the run needs_human and names the port', async () => {
    const { state } = arrangeMockup(UI_YAML);
    const spawner = createFakeSpawner();
    const browser = createFakeUiBrowser({ takenPorts: [5173] });

    const { result } = await run(state, { build: 'build-edit' }, { ui: { spawner, browser, pages: createFakeBrowserDriver() } });

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message: 'The UI of FE-123 was not captured: Port 5173 (ui.port) is already taken, so the dev server was not started.',
      nextCommand: STATUS,
    });
    expect(spawner.requests).toEqual([]);
    expect(state.rows('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
  });

  test('a mockup without a ui config stops the run needs_human and names the keys', async () => {
    const { state } = arrangeMockup('');

    const { result } = await run(state, { build: 'build-edit' });

    expectStop(result, {
      exit: 1,
      code: 'verify_failed',
      message:
        'The UI of FE-123 was not captured: The run has a mockup and the repo config has no ui.dev_server, ui.url, ui.port and ui.viewports.',
      nextCommand: STATUS,
    });
    expect(state.rows('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
  });
});
