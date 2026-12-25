import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runCli, type RunCliOptions } from '../../src/cli/main.js';
import { createPlanCommand } from '../../src/cli/plan.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runInput } from '../support/event-log.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { scopeConfig } from '../support/write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const createdHomes: string[] = [];
let previousFactoryHome: string | undefined;

afterEach(() => {
  if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
  else process.env.FACTORY_HOME = previousFactoryHome;
  previousFactoryHome = undefined;
  for (const home of createdHomes.splice(0)) rmSync(home, { recursive: true, force: true });
});

async function capture(argv: string[], overrides: Partial<Omit<RunCliOptions, 'argv' | 'stdout' | 'stderr'>> = {}): Promise<CliRun> {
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

async function arrangeSampleHome(): Promise<{ factoryHome: string; checkout: string }> {
  previousFactoryHome ??= process.env.FACTORY_HOME;
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-plan-restart-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return { factoryHome, checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app') };
}

const ticket = () => ({
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description `src/todos.ts`.',
  acceptanceCriteria: 'Example criteria',
  status: 'To Do',
});

function planCommand(deps: FakeDeps, factoryHome: string, scenario = 'plan-only.json') {
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  return createPlanCommand({
    deps,
    source: createRecordingTicketSource({ tickets: { 'FE-123': ticket() } }),
    runtime: ({ deps: clock, log, spawner, processTable }) =>
      createFakeWorkerRuntime({
        scenario: loadScenario(join(SCENARIOS, scenario)),
        spawner,
        processTable,
        deps: clock,
        eventLog: log,
      }),
    model: 'test-model',
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    writeScope: { config: scopeConfig(), tempDir },
  });
}

function createdPath(runId: string): string {
  const row = query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'worktree_created'", runId)[0];
  return String((JSON.parse(String(row?.payload_json)) as { path: string }).path);
}

function runStatus(runId: string): string {
  return String(query('SELECT status FROM runs WHERE run_id = ?', runId)[0]?.status);
}

describe('factory plan starts again in a new worktree folder', () => {
  test('after abandon, a second plan of FE-123 uses a new run folder and leaves the first worktree unchanged', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const deps = createFakeDeps();
    const plan = () => capture(['plan', 'FE-123', '--json'], { cwd: checkout, commands: { plan: planCommand(deps, factoryHome) } });

    const first = await plan();
    expect(first.exitCode, first.stderr).toBe(0);
    const firstId = String((parseEnvelope(first).data as { run_id: string }).run_id);
    const firstPath = createdPath(firstId);
    writeFileSync(join(firstPath, 'kept.txt'), 'kept\n');

    const abandoned = await capture(['abandon', 'FE-123', '--json'], { cwd: checkout });
    expect(abandoned.exitCode, abandoned.stderr).toBe(0);

    const second = await plan();
    expect(second.exitCode, second.stderr).toBe(0);
    const secondId = String((parseEnvelope(second).data as { run_id: string }).run_id);

    expect(secondId).not.toBe(firstId);
    expect(createdPath(secondId).endsWith(`/todo-app/FE-123/${secondId}`)).toBe(true);
    expect(createdPath(firstId)).toBe(firstPath);
    expect(readFileSync(join(firstPath, 'kept.txt'), 'utf8')).toBe('kept\n');
    expect(existsSync(firstPath)).toBe(true);
  });

  test.each(['breach', 'refused'] as const)(
    'after a %s run, factory plan FE-123 starts in a new folder and leaves the ended worktree',
    async (status) => {
      const { factoryHome, checkout } = await arrangeSampleHome();
      const deps = createFakeDeps();
      const plan = () => capture(['plan', 'FE-123', '--json'], { cwd: checkout, commands: { plan: planCommand(deps, factoryHome) } });

      const first = await plan();
      expect(first.exitCode, first.stderr).toBe(0);
      const firstId = String((parseEnvelope(first).data as { run_id: string }).run_id);
      const firstPath = createdPath(firstId);
      writeFileSync(join(firstPath, 'kept.txt'), 'kept\n');
      const log = openEventLog({ env: process.env, deps, factoryVersion: '0.0.0-test' });
      try {
        log.updateRunStatus(firstId, status, deps.toIso(deps.now()));
      } finally {
        log.close();
      }

      const second = await plan();
      expect(second.exitCode, second.stderr).toBe(0);
      const secondId = String((parseEnvelope(second).data as { run_id: string }).run_id);

      expect(createdPath(secondId).endsWith(`/todo-app/FE-123/${secondId}`)).toBe(true);
      expect(existsSync(firstPath)).toBe(true);
      expect(readFileSync(join(firstPath, 'kept.txt'), 'utf8')).toBe('kept\n');
    },
  );

  test('a plan that fails the overlap check leaves the run refused, and a second plan fails the same way', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const deps = createFakeDeps();
    const log = openEventLog({ env: process.env, deps, factoryVersion: '0.0.0-test' });
    try {
      log.insertRun(runInput({ run_id: 'run-overlap', repo: 'todo-app', ticket: 'FE-124', status: 'routing' }));
    } finally {
      log.close();
    }
    const plan = () => capture(['plan', 'FE-123', '--json'], { cwd: checkout, commands: { plan: planCommand(deps, factoryHome) } });

    const first = await plan();
    const second = await plan();

    for (const result of [first, second]) {
      expect(result.exitCode, result.stderr).toBe(2);
      const error = parseEnvelope(result).errors[0];
      expect(error?.code).toBe('worktree_overlap');
      expect(error?.code).not.toBe('run_active');
      expect(error?.code).not.toBe('run_already_active');
    }
    const left = query("SELECT run_id, status FROM runs WHERE ticket = 'FE-123' ORDER BY rowid");
    expect(left.map((row) => row.status)).toEqual(['refused', 'refused']);
    expect(runStatus(String(left[0]?.run_id))).toBe('refused');
  });

  test('factory plan FE-123 again while the run is awaiting_approval is run_already_active', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const deps = createFakeDeps();
    const plan = () => capture(['plan', 'FE-123', '--json'], { cwd: checkout, commands: { plan: planCommand(deps, factoryHome) } });

    const first = await plan();
    expect(first.exitCode, first.stderr).toBe(0);
    const runId = String((parseEnvelope(first).data as { run_id: string }).run_id);

    const second = await plan();
    expect(second.exitCode, second.stderr).toBe(2);
    expect(parseEnvelope(second).errors[0]).toEqual({
      code: 'run_already_active',
      message: `Ticket FE-123 in todo-app already has an active run: ${runId} (status awaiting_approval).`,
      where: 'runs (todo-app, FE-123)',
      next: 'Run `factory status` to see it. Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.',
    });
    expect(parseEnvelope(second).next_command).toBe('factory status');
    expect(query('SELECT run_id FROM runs')).toEqual([{ run_id: runId }]);
  });
});

describe('factory plan --replace abandons an open run then plans', () => {
  test('factory plan FE-123 --replace with no prior run still plans', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const deps = createFakeDeps();
    const planned = await capture(['plan', 'FE-123', '--replace', '--json'], {
      cwd: checkout,
      commands: { plan: planCommand(deps, factoryHome) },
    });

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(parseEnvelope(planned).data).toMatchObject({ ticket: 'FE-123', status: 'awaiting_approval' });
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'awaiting_approval' }]);
  });

  test('factory plan FE-123 --replace after awaiting_approval abandons that run and plans again', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const deps = createFakeDeps();
    const plan = (args: string[]) =>
      capture(['plan', 'FE-123', ...args, '--json'], { cwd: checkout, commands: { plan: planCommand(deps, factoryHome) } });

    const first = await plan([]);
    expect(first.exitCode, first.stderr).toBe(0);
    const firstId = String((parseEnvelope(first).data as { run_id: string }).run_id);
    const firstPath = createdPath(firstId);
    writeFileSync(join(firstPath, 'kept.txt'), 'kept\n');

    const replaced = await plan(['--replace']);
    expect(replaced.exitCode, replaced.stderr).toBe(0);
    const secondId = String((parseEnvelope(replaced).data as { run_id: string }).run_id);

    expect(secondId).not.toBe(firstId);
    expect(runStatus(firstId)).toBe('abandoned');
    expect(runStatus(secondId)).toBe('awaiting_approval');
    expect(existsSync(firstPath)).toBe(true);
    expect(readFileSync(join(firstPath, 'kept.txt'), 'utf8')).toBe('kept\n');
  });

  test('factory plan FE-123 --replace after a needs_human plan stop abandons that run and plans again', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const deps = createFakeDeps();
    const first = await capture(['plan', 'FE-123', '--json'], {
      cwd: checkout,
      commands: { plan: planCommand(deps, factoryHome, 'plan-invalid.json') },
    });
    expect(first.exitCode, first.stderr).toBe(1);
    const firstId = String(query('SELECT run_id FROM runs')[0]?.run_id);
    expect(runStatus(firstId)).toBe('needs_human');
    const firstPath = createdPath(firstId);
    writeFileSync(join(firstPath, 'kept.txt'), 'kept\n');

    const replaced = await capture(['plan', 'FE-123', '--replace', '--json'], {
      cwd: checkout,
      commands: { plan: planCommand(deps, factoryHome) },
    });
    expect(replaced.exitCode, replaced.stderr).toBe(0);
    const secondId = String((parseEnvelope(replaced).data as { run_id: string }).run_id);

    expect(secondId).not.toBe(firstId);
    expect(runStatus(firstId)).toBe('abandoned');
    expect(runStatus(secondId)).toBe('awaiting_approval');
    expect(existsSync(firstPath)).toBe(true);
    expect(readFileSync(join(firstPath, 'kept.txt'), 'utf8')).toBe('kept\n');
  });

  test('factory plan FE-123 --replace after a cost_missing stop abandons that run and plans again', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const deps = createFakeDeps();
    const plan = () => capture(['plan', 'FE-123', '--json'], { cwd: checkout, commands: { plan: planCommand(deps, factoryHome) } });

    const first = await plan();
    expect(first.exitCode, first.stderr).toBe(0);
    const firstId = String((parseEnvelope(first).data as { run_id: string }).run_id);
    const firstPath = createdPath(firstId);
    writeFileSync(join(firstPath, 'kept.txt'), 'kept\n');
    const log = openEventLog({ env: process.env, deps, factoryVersion: '0.0.0-test' });
    try {
      log.updateRunStatus(firstId, 'cost_missing', deps.toIso(deps.now()));
    } finally {
      log.close();
    }

    const replaced = await capture(['plan', 'FE-123', '--replace', '--json'], {
      cwd: checkout,
      commands: { plan: planCommand(deps, factoryHome) },
    });
    expect(replaced.exitCode, replaced.stderr).toBe(0);
    const secondId = String((parseEnvelope(replaced).data as { run_id: string }).run_id);

    expect(secondId).not.toBe(firstId);
    expect(runStatus(firstId)).toBe('abandoned');
    expect(runStatus(secondId)).toBe('awaiting_approval');
    expect(existsSync(firstPath)).toBe(true);
    expect(readFileSync(join(firstPath, 'kept.txt'), 'utf8')).toBe('kept\n');
  });
});
