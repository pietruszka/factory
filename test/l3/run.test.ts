import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { z } from 'zod';

import { runCli, type RunCliOptions } from '../../src/cli/main.js';
import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { openRaw } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { scopeConfig } from '../support/write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/example.test.ts::example criterion"\n  - ac: 2\n    test: "test/example.test.ts::another criterion"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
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
const CHANGED_TICKET = {
  ...STORED_TICKET,
  acceptanceCriteria: 'Given a run folder, the acceptance criteria changed.',
};
const DRAFT_URL = 'https://example.invalid/pull/17';

const createdHomes: string[] = [];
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
  for (const home of createdHomes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
  await cleanupRunStateTest();
});

async function capture(
  argv: string[],
  overrides: Partial<Omit<RunCliOptions, 'argv' | 'stdout' | 'stderr'>> = {},
): Promise<CliRun> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli({
    processVersion: 'v22.13.0',
    runGitVersion: async () => 'git version 2.40.0',
    packageVersion: '0.0.0-test',
    ...overrides,
    argv,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { exitCode, stdout, stderr };
}

function query(sql: string, ...params: Array<string | number | null>): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    return reader.query(sql, ...params);
  } finally {
    reader.close();
  }
}

/** Marked throwaway FACTORY_HOME with the unpacked sample. Never the real factory home. */
async function arrangeSampleHome(): Promise<{ factoryHome: string; checkout: string }> {
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-run-l3-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  // Preflight requires the model roles; version: 1 alone is not enough.
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return { factoryHome, checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app') };
}

const exampleTicket = () => ({
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description `src/todos.ts`.',
  acceptanceCriteria: 'Example criteria',
  status: 'To Do',
});

/** One `factory <name> FE-123` in a fresh sample home with the `plan-only` scenario; records every request. */
async function planThrough(name: 'plan' | 'run') {
  const { factoryHome, checkout } = await arrangeSampleHome();
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const requests: StepRequest[] = [];
  const runtime: NonNullable<PlanCommandOptions['runtime']> = ({ deps, log, spawner, processTable }) => {
    const fake = createFakeWorkerRuntime({
      scenario: loadScenario(join(SCENARIOS, 'plan-only.json')),
      spawner,
      processTable,
      deps,
      eventLog: log,
    });
    return {
      ...fake,
      start: (request) => {
        requests.push(request);
        return fake.start(request);
      },
    };
  };
  const options: PlanCommandOptions = {
    deps: createFakeDeps(),
    source: createRecordingTicketSource({ tickets: { 'FE-123': exampleTicket() } }),
    runtime,
    model: 'test-model',
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    writeScope: { config: scopeConfig(), tempDir },
  };
  const commands: NonNullable<RunCliOptions['commands']> = name === 'plan' ? { plan: createPlanCommand(options) } : { run: createRunCommand({ ...options, codeHost: createRecordingCodeHost({}) }) };
  const result = await capture([name, 'FE-123', '--json'], { cwd: checkout, commands });
  return { result, requests, factoryHome };
}

const DROPPED_COLUMNS = new Set(['id', 'run_id', 'started_at', 'ended_at']);

/** Rows without ids and timestamps, with this home's path prefix replaced. Reads the current FACTORY_HOME. */
function normalised(factoryHome: string) {
  const clean = (row: Record<string, unknown>): unknown =>
    JSON.parse(
      JSON.stringify(Object.fromEntries(Object.entries(row).filter(([column]) => !DROPPED_COLUMNS.has(column)))).replaceAll(
        factoryHome,
        '<HOME>',
      ),
    );
  return {
    runs: query('SELECT * FROM runs ORDER BY rowid').map(clean),
    types: query('SELECT type FROM events ORDER BY id').map((row) => String(row.type)),
    planContracts: query("SELECT payload_json FROM events WHERE type = 'plan_contract' ORDER BY id").map((row) =>
      clean({ payload: String(row.payload_json) }),
    ),
    planMd: readFileSync(join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'runs', String(query('SELECT run_id FROM runs ORDER BY rowid DESC LIMIT 1')[0]?.run_id), 'plan.md'), 'utf8'),
  };
}

const runIdOf = (run: CliRun): string => z.object({ run_id: z.string() }).parse(parseEnvelope(run).data).run_id;

/** `run-1` of `example-frontend` / `FE-123` in the given status. Nothing else is written. */
function arrange(status: string): RunStateFixture {
  const state = runStateFixture();
  pointEnvAt(state);
  state.arrange(status);
  return state;
}

const writePlan = (state: RunStateFixture): void => writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN_BODY);

const writePack = (state: RunStateFixture): void => {
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
};

const writeTicketJson = (state: RunStateFixture): void =>
  writeFileSync(
    join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
    `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
  );

/** Plan and pack written and approved, the ticket snapshot written when `ticketJson`. */
function arrangeApproved(opts: { ticketJson?: boolean } = {}): RunStateFixture {
  const state = arrange('awaiting_approval');
  writePlan(state);
  writePack(state);
  injectApproval(state);
  if (opts.ticketJson ?? true) writeTicketJson(state);
  return state;
}

/** `factory run FE-123` in the fixture's checkout with a fake planner that records its requests. */
async function runFe123(state: RunStateFixture, ticket: typeof STORED_TICKET = STORED_TICKET) {
  const worker = state.scenarioRuntime('plan-only');
  const tempDir = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const command = createRunCommand({
    codeHost: createRecordingCodeHost({}),
    deps: state.fx.deps,
    source: createRecordingTicketSource({ tickets: { 'FE-123': ticket } }),
    runtime: () => worker.runtime,
    model: 'test-model',
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    writeScope: { config: scopeConfig(), tempDir },
  });
  pointEnvAt(state);
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests: worker.requests };
}

/** Asserts a refusal envelope. */
function expectRefusal(
  result: CliRun,
  expected: { code: string; message: string; nextCommand: string | null; where?: string },
): void {
  expect(result.exitCode, result.stderr).toBe(2);
  const envelope = parseEnvelope(result);
  expect(envelope.ok).toBe(false);
  const error: Record<string, string> = { code: expected.code, message: expected.message };
  if (expected.where !== undefined) error.where = expected.where;
  expect(envelope.errors[0]).toMatchObject(error);
  expect(envelope.next_command).toBe(expected.nextCommand);
}

const payloadsOf = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((row) => JSON.parse(String(row.payload_json)));

const countOf = (state: RunStateFixture, type: string): number =>
  Number(state.rows('SELECT COUNT(*) AS n FROM events WHERE type = ?', type)[0]?.n);

describe('factory run', () => {
  test('factory run with no run plans and stops awaiting_approval', async () => {
    const { result, requests } = await planThrough('run');

    expect(result.exitCode, result.stderr).toBe(0);
    const runId = runIdOf(result);
    expect(parseEnvelope(result)).toMatchObject({
      command: 'run',
      ok: true,
      message: `Planned FE-123 (run ${runId}); it is awaiting_approval.`,
      next_command: 'factory approve FE-123',
      data: { status: 'awaiting_approval', approvable: true },
    });
    expect(readFileSync(join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'runs', runId, 'plan.md'), 'utf8')).toBe(PLAN_BODY);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.role === 'planner')).toBe(true);
    const types = query('SELECT type FROM events ORDER BY id').map((row) => row.type);
    expect(types).not.toContain('worktree_install');
    expect(types).not.toContain('ticket_check');
  });

  test('factory run refuses a run with no approval', async () => {
    const state = arrange('awaiting_approval');
    writePlan(state);

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'approval_missing',
      message: 'Run run-1 has no recorded approval, so it cannot start building.',
      nextCommand: null,
    });
    expect(requests).toHaveLength(0);
    expect(state.status()).toBe('awaiting_approval');
  });

  test('factory run refuses a plan edited after approval', async () => {
    const state = arrange('awaiting_approval');
    writePlan(state);
    injectApproval(state);
    appendFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), '\nA hand edit.\n');

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'plan_changed_since_approval',
      message: 'Run run-1 is not approved for the current plan.md, so it cannot start building.',
      nextCommand: 'factory approve FE-123',
    });
    expect(state.status()).toBe('awaiting_approval');
    expect(requests).toHaveLength(0);
  });

  test('factory run names the changed acceptance criteria and records ticket_check', async () => {
    const state = arrangeApproved();

    const { result, requests } = await runFe123(state, CHANGED_TICKET);

    expectRefusal(result, {
      code: 'ticket_changed',
      message: 'Ticket changed since the snapshot (acceptanceCriteria). Re-plan with factory plan FE-123.',
      nextCommand: 'factory plan FE-123',
      where: 'ticket.json',
    });
    expect(payloadsOf(state, 'ticket_check')).toEqual([{ ok: false, changed: ['acceptanceCriteria'] }]);
    expect(state.status()).toBe('awaiting_approval');
    expect(requests).toHaveLength(0);
    expect(countOf(state, 'worktree_install')).toBe(0);
  });

  test('factory run says so when the stored digest does not match the stored ticket', async () => {
    const state = arrangeApproved();
    writeFileSync(
      join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
      `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: 'a'.repeat(64) } }, null, 2)}\n`,
    );

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'ticket_changed',
      message:
        'Ticket changed since the snapshot (the stored digest does not match its stored fields). Re-plan with factory plan FE-123.',
      nextCommand: 'factory plan FE-123',
      where: 'ticket.json',
    });
    expect(payloadsOf(state, 'ticket_check')).toEqual([{ ok: false, changed: [] }]);
    expect(requests).toHaveLength(0);
  });

  test('factory run refuses a missing ticket.json', async () => {
    const state = arrangeApproved({ ticketJson: false });

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'ticket_snapshot_missing',
      message: 'Run run-1 has no ticket.json, so the ticket cannot be re-read. Re-plan with factory plan FE-123.',
      nextCommand: 'factory plan FE-123',
    });
    expect(state.status()).toBe('awaiting_approval');
    expect(requests).toHaveLength(0);
    expect(countOf(state, 'ticket_check')).toBe(0);
  });

  test('factory run on a passed run names the latest draft PR', async () => {
    const state = arrange('passed');
    state.fx.log.appendEvent({ run_id: 'run-1', type: 'draft_pr', payload: { number: 16 } });
    state.fx.log.appendEvent({ run_id: 'run-1', type: 'draft_pr', payload: { number: 17, url: DRAFT_URL } });

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'run_passed',
      message: `Run run-1 of FE-123 already passed. Draft PR #17 ${DRAFT_URL}.`,
      nextCommand: null,
    });
    expect(requests).toHaveLength(0);
    expect(state.rows('SELECT run_id FROM runs')).toHaveLength(1);
    expect(countOf(state, 'worktree_created')).toBe(0);
  });

  test('factory run on a building run points at resume', async () => {
    const state = arrange('building');

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'run_active',
      message: 'Run run-1 of FE-123 is building. Resume it with factory resume FE-123.',
      nextCommand: 'factory resume FE-123',
    });
    expect(state.status()).toBe('building');
    expect(requests).toHaveLength(0);
  });

  test.each(['cost_missing', 'needs_human'] as const)(
    'factory run on a planning %s stop points at abandon, not resume',
    async (status) => {
      const state = arrange(status);

      const { result, requests } = await runFe123(state);

      expectRefusal(result, {
        code: 'run_active',
        message: `Run run-1 of FE-123 is ${status}. Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.`,
        nextCommand: 'factory abandon FE-123',
      });
      expect(parseEnvelope(result).errors[0]?.message).not.toContain('factory resume');
      expect(state.status()).toBe(status);
      expect(requests).toHaveLength(0);
    },
  );

  test('factory run on a planning timeout with no plan.md points at resume --minutes +15', async () => {
    const state = arrange('timeout');

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'run_active',
      message: 'Run run-1 of FE-123 is timeout. Resume it with factory resume FE-123 --minutes +15.',
      nextCommand: 'factory resume FE-123 --minutes +15',
    });
    expect(state.status()).toBe('timeout');
    expect(requests).toHaveLength(0);
  });

  test('factory plan and factory run write the same plan', async () => {
    const viaPlan = await planThrough('plan');
    const planRows = normalised(viaPlan.factoryHome);
    const viaRun = await planThrough('run');
    const runRows = normalised(viaRun.factoryHome);

    expect(viaPlan.result.exitCode, viaPlan.result.stderr).toBe(0);
    expect(viaRun.result.exitCode, viaRun.result.stderr).toBe(0);
    expect(planRows.planMd).toBe(PLAN_BODY);
    expect(runRows.planMd).toBe(PLAN_BODY);
    expect(runRows).toEqual(planRows);
    expect(parseEnvelope(viaPlan.result).command).toBe('plan');
    expect(parseEnvelope(viaRun.result).command).toBe('run');
    expect(parseEnvelope(viaPlan.result).next_command).toBe('factory approve FE-123');
    expect(parseEnvelope(viaRun.result).next_command).toBe('factory approve FE-123');
  });

  test('factory run stops with config_drift before any worker', async () => {
    const state = arrangeApproved();

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'config_drift',
      message: 'Config drift in package_manager: package_manager is npm but the repo has no package-lock.json.',
      nextCommand: null,
    });
    expect(state.status()).toBe('awaiting_approval');
    expect(requests).toHaveLength(0);
    expect(payloadsOf(state, 'preflight')).toMatchObject([{ ok: false, failed: { code: 'config_drift' } }]);
  });

  test('a passed run with no draft_pr row still refuses', async () => {
    const state = arrange('passed');

    const { result, requests } = await runFe123(state);

    expectRefusal(result, {
      code: 'run_passed',
      message: 'Run run-1 of FE-123 already passed. There is no stored draft PR.',
      nextCommand: null,
    });
    expect(requests).toHaveLength(0);
  });

  test('a refused run starts a new plan', async () => {
    const state = arrange('refused');

    const { result } = await runFe123(state);

    expect(result.exitCode).not.toBe(0);
    const code = parseEnvelope(result).errors[0]?.code;
    expect(code).not.toBe('run_active');
    expect(code).not.toBe('run_passed');
    expect(Number(state.rows('SELECT COUNT(*) AS n FROM runs')[0]?.n)).toBe(2);
  });

  test('factory run on an abandoned run plans a new run and stops at awaiting_approval', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const seed = openEventLog({ env: process.env, deps: createFakeDeps(), factoryVersion: '0.0.0-test' });
    try {
      seed.insertRun({
        run_id: 'run-1',
        repo: 'todo-app',
        ticket: 'FE-123',
        flow: 'A',
        status: 'preflight',
        base_commit: 'abc1234',
        config_hash: '0'.repeat(64),
        factory_version: '0.0.0-test',
      });
      seed.updateRunStatus('run-1', 'abandoned');
    } finally {
      seed.close();
    }

    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const runtime: NonNullable<PlanCommandOptions['runtime']> = ({ deps, log, spawner, processTable }) =>
      createFakeWorkerRuntime({
        scenario: loadScenario(join(SCENARIOS, 'plan-only.json')),
        spawner,
        processTable,
        deps,
        eventLog: log,
      });
    const result = await capture(['run', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        run: createRunCommand({
          deps: createFakeDeps(),
          source: createRecordingTicketSource({ tickets: { 'FE-123': exampleTicket() } }),
          runtime,
          model: 'test-model',
          probe: probe(),
          loadCatalog: catalogSpy().loadCatalog,
          writeScope: { config: scopeConfig(), tempDir },
          codeHost: createRecordingCodeHost({}),
        }),
      },
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result).next_command).toBe('factory approve FE-123');
    const runs = query('SELECT run_id, status FROM runs ORDER BY rowid');
    expect(runs).toHaveLength(2);
    expect(runs[0]).toEqual({ run_id: 'run-1', status: 'abandoned' });
    expect(runs[1]).toMatchObject({ status: 'awaiting_approval' });
    expect(runs[1]?.run_id).not.toBe('run-1');
  });

  test('factory run FE-123 on a version 1 log migrates it and the message starts with the upgrade warning', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const created = openEventLog({ env: process.env, deps: createFakeDeps(), factoryVersion: '0.0.0-test' });
    created.close();
    const raw = openRaw(join(factoryHome, 'factory.db'));
    raw.exec('PRAGMA busy_timeout = 5000');
    raw.exec('PRAGMA foreign_keys = OFF');
    raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    raw.prepare("INSERT INTO events (run_id, type, started_at) VALUES ('missing', 'kept', '2026-01-01T00:00:00.000Z')").run();
    raw.exec('ALTER TABLE processes DROP COLUMN start_time');
    raw.prepare("UPDATE meta SET value = '1' WHERE key = 'schema_version'").run();
    raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    raw.close();

    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const runtime: NonNullable<PlanCommandOptions['runtime']> = ({ deps, log, spawner, processTable }) =>
      createFakeWorkerRuntime({
        scenario: loadScenario(join(SCENARIOS, 'plan-only.json')),
        spawner,
        processTable,
        deps,
        eventLog: log,
      });
    const result = await capture(['run', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        run: createRunCommand({
          deps: createFakeDeps(),
          source: createRecordingTicketSource({ tickets: { 'FE-123': exampleTicket() } }),
          runtime,
          model: 'test-model',
          probe: probe(),
          loadCatalog: catalogSpy().loadCatalog,
          writeScope: { config: scopeConfig(), tempDir },
          codeHost: createRecordingCodeHost({}),
        }),
      },
    });

    expect(result.exitCode, result.stderr).toBe(0);
    const envelope = parseEnvelope(result);
    const runId = String((envelope.data as { run_id: string }).run_id);
    expect(envelope.message).toBe(
      `Warning: foreign key violation already present: events rowid 1\nPlanned FE-123 (run ${runId}); it is awaiting_approval.`,
    );
    const version = openRaw(join(factoryHome, 'factory.db'), { readOnly: true });
    expect(String(version.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value)).toBe('5');
    version.close();
  });
});
