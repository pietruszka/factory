import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runCli, type RunCliOptions } from '../../src/cli/main.js';
import { createPlanCommand } from '../../src/cli/plan.js';
import { defaultCommands, lookupCommand } from '../../src/cli/router.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { FactoryError } from '../../src/platform/errors.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { assertTicketUnchanged } from '../../src/run-folder/intake.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { worktreePath } from '../../src/worktree/path.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { scopeConfig } from '../support/write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const PLAN_BODY = '# Plan\n\nExample plan.\n';
const SHA256 = /^[0-9a-f]{64}$/;

function exampleTicket() {
  return {
    key: 'FE-123',
    summary: 'Example summary',
    description: 'Example description',
    acceptanceCriteria: 'Example criteria',
    status: 'To Do',
  };
}

const createdHomes: string[] = [];
let previousFactoryHome: string | undefined;

afterEach(() => {
  if (previousFactoryHome === undefined) {
    delete process.env.FACTORY_HOME;
  } else {
    process.env.FACTORY_HOME = previousFactoryHome;
    previousFactoryHome = undefined;
  }
  for (const home of createdHomes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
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

function query(env: NodeJS.ProcessEnv, sql: string, ...params: Array<string | number | null>): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env });
  try {
    return reader.query(sql, ...params);
  } finally {
    reader.close();
  }
}

/** Marked throwaway FACTORY_HOME with the unpacked sample. Never the real factory home. */
async function arrangeSampleHome(): Promise<{ factoryHome: string; checkout: string }> {
  previousFactoryHome ??= process.env.FACTORY_HOME;
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-plan-l3-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  // Preflight requires the model roles; version: 1 alone is not enough.
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return { factoryHome, checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app') };
}

async function planFe123(
  checkout: string,
  factoryHome: string,
  ticket = exampleTicket(),
): Promise<{ planned: CliRun; ticket: ReturnType<typeof exampleTicket> }> {
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const source = createRecordingTicketSource({ tickets: { 'FE-123': ticket } });
  const planned = await capture(['plan', 'FE-123', '--json'], {
    cwd: checkout,
    processVersion: 'v22.13.0',
    runGitVersion: async () => 'git version 2.40.0',
    commands: {
      plan: createPlanCommand({
        deps: createFakeDeps(),
        source,
        runtime: ({ deps, log, spawner, processTable }) =>
          createFakeWorkerRuntime({
            scenario: loadScenario(join(SCENARIOS, 'plan-only.json')),
            spawner,
            processTable,
            deps,
            eventLog: log,
          }),
        model: 'test-model',
        probe: probe(),
        loadCatalog: catalogSpy().loadCatalog,
        writeScope: { config: scopeConfig(), tempDir },
      }),
    },
  });
  return { planned, ticket };
}

describe('factory plan at L3', () => {
  test('factory plan writes the snapshot and the plan, then waits for approval', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const { planned } = await planFe123(checkout, factoryHome);

    expect(lookupCommand(defaultCommands, 'plan')).toEqual(expect.objectContaining({ positionals: ['ticket'] }));
    expect(planned.exitCode, planned.stderr).toBe(0);
    const envelope = parseEnvelope(planned);
    expect(envelope).toMatchObject({
      command: 'plan',
      ok: true,
      next_command: 'factory approve FE-123',
      data: { status: 'awaiting_approval', ticket: 'FE-123', repo: 'todo-app' },
    });
    const runId = (envelope.data as { run_id: string }).run_id;
    expect(runId).toMatch(/^run_/);

    const env = process.env;
    const runFolder = runFolderPath(env, 'todo-app', 'FE-123');
    const worktree = worktreePath(env, 'todo-app', 'FE-123');
    const snapshot = JSON.parse(readFileSync(join(runFolder, 'ticket.json'), 'utf8')) as {
      ticket: { key: string };
      hash: { algorithm: string; digest: string };
    };
    expect(snapshot.ticket.key).toBe('FE-123');
    expect(snapshot.hash.algorithm).toBe('sha256');
    expect(snapshot.hash.digest).toMatch(SHA256);
    expect(readFileSync(join(runFolder, 'plan.md'), 'utf8')).toBe(PLAN_BODY);
    expect(existsSync(join(worktree, 'plan.md'))).toBe(false);
    expect(existsSync(join(runFolder, 'report.md'))).toBe(false);
    expect(existsSync(join(worktree, 'node_modules'))).toBe(false);
    expect(query(env, 'SELECT step, status, exit_reason FROM steps WHERE run_id = ? AND step = ?', runId, 'plan')).toEqual([
      { step: 'plan', status: 'done', exit_reason: 'ok' },
    ]);
    expect(query(env, 'SELECT status FROM runs WHERE run_id = ?', runId)).toEqual([{ status: 'awaiting_approval' }]);
  });

  test('a changed ticket is rejected by assertTicketUnchanged; an unchanged ticket is not', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const { planned, ticket } = await planFe123(checkout, factoryHome);
    expect(planned.exitCode, planned.stderr).toBe(0);

    const snapshot = JSON.parse(
      readFileSync(join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'ticket.json'), 'utf8'),
    ) as { hash: { digest: string } };

    expect(() => assertTicketUnchanged(snapshot, ticket)).not.toThrow();

    ticket.summary = 'Example summary changed';
    try {
      assertTicketUnchanged(snapshot, ticket);
      expect.fail('expected a FactoryError refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(FactoryError);
      const refusal = error as FactoryError;
      expect(refusal.code).toBe('ticket_changed');
      expect(refusal.exitCode).toBe(2);
      expect(refusal.message).toContain('factory plan FE-123');
      expect(refusal.nextCommand).toBe('factory plan FE-123');
    }
  });
});
