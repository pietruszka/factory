import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createApproveCommand } from '../../src/cli/approve.js';
import { runCli, type RunCliOptions } from '../../src/cli/main.js';
import { createPlanCommand } from '../../src/cli/plan.js';
import { defaultCommands, lookupCommand } from '../../src/cli/router.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { FactoryError } from '../../src/platform/errors.js';
import { resolveFactoryPaths } from '../../src/platform/paths.js';
import type { RunCommand } from '../../src/ports/run-command.js';
import { createFakeBrowserDriver, type BrowserDriver } from '../../src/ports/browser-session.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import { assertTicketUnchanged } from '../../src/run-folder/intake.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { worktreePath } from '../../src/worktree/path.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario, type WorkerScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { scopeConfig } from '../support/write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    test: "test/example.test.ts::example criterion"\n  - ac: 2\n    test: "test/example.test.ts::another criterion"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
const SHA256 = /^[0-9a-f]{64}$/;
// The description names a T1 path so the router accepts the ticket.
const VIEW_FIXTURE = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'acli', 'fe-123-view.json'), 'utf8').replace(
  'Example description.',
  'Example description `src/todos.ts`.',
);
const AUTH_ARGS = ['jira', 'auth', 'status'];
const VIEW_ARGS = ['jira', 'workitem', 'view', 'FE-123', '--json', '--fields', 'key,summary,status,description,labels,issuelinks'];

/** Local fake runner: records each call and answers from a script. Throws when the script is empty. */
function scriptedRun(replies: Array<{ stdout: string; exitCode: number }>): {
  run: RunCommand;
  calls: Array<[string, readonly string[]]>;
} {
  const calls: Array<[string, readonly string[]]> = [];
  const run: RunCommand = (command, args) => {
    calls.push([command, [...args]]);
    const reply = replies.shift();
    if (!reply) {
      throw new Error('unexpected command');
    }
    return Promise.resolve(reply);
  };
  return { run, calls };
}

function exampleTicket() {
  return {
    key: 'FE-123',
    summary: 'Example summary',
    description: 'Example description `src/todos.ts`.',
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

function artifacts(runFolder: string, runId?: string): string {
  const id = runId ?? String(query(process.env, 'SELECT run_id FROM runs ORDER BY rowid DESC LIMIT 1')[0]?.run_id);
  return join(runFolder, 'runs', id);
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

const planEvents = (): unknown[] =>
  query(process.env, "SELECT payload_json FROM events WHERE type = 'plan_contract' ORDER BY id").map((row) =>
    JSON.parse(String(row.payload_json)),
  );

const runStops = () =>
  query(process.env, "SELECT status, payload_json FROM events WHERE type = 'run_stop' ORDER BY id").map((row) => ({
    status: row.status,
    payload: JSON.parse(String(row.payload_json)) as unknown,
  }));

const usageRows = () =>
  query(process.env, "SELECT step, cost_usd, usage_source FROM events WHERE type = 'usage' ORDER BY id");

const errorOf = (run: CliRun) =>
  parseEnvelope(run) as unknown as {
    next_command: string | null;
    data: { approvable?: boolean; open_questions?: string[] };
    errors: Array<{ code: string; message: string; where?: string }>;
  };

/** The canonical plan with the front matter lines named in `front` replaced. */
const planBody = (front: { checks?: string; questions?: string; paths?: string } = {}): string =>
  `---\n${front.paths ?? 'allowed_paths:\n  - src/todos.ts\n'}deny_paths: []\n${front.checks ?? 'ac_checks:\n  - ac: 1\n    manual: "Open the page."\n  - ac: 2\n    manual: "Open the page again."\n'}${front.questions ?? 'open_questions: []\n'}---\n\n# Plan\n\nExample plan.\n`;

/** A fresh sample home and one `factory plan FE-123` with an inline scenario; records every planner request. */
async function planWith(opts: {
  scenario: WorkerScenario;
  ticket?: Partial<ReturnType<typeof exampleTicket>>;
  repoAppend?: string;
  pages?: Pick<BrowserDriver, 'hasVideo'>;
}) {
  const { factoryHome, checkout } = await arrangeSampleHome();
  if (opts.repoAppend !== undefined) {
    appendFileSync(join(factoryHome, 'repos', 'todo-app.yaml'), `\n${opts.repoAppend}`);
  }
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const requests: StepRequest[] = [];
  const source = createRecordingTicketSource({ tickets: { 'FE-123': { ...exampleTicket(), ...opts.ticket } } });
  const planned = await capture(['plan', 'FE-123', '--json'], {
    cwd: checkout,
    commands: {
      plan: createPlanCommand({
        deps: createFakeDeps(),
        source,
        runtime: ({ deps, log, spawner, processTable }) => {
          const fake = createFakeWorkerRuntime({ scenario: opts.scenario, spawner, processTable, deps, eventLog: log });
          return {
            ...fake,
            start: (request) => {
              requests.push(request);
              return fake.start(request);
            },
          };
        },
        model: 'test-model',
        probe: probe(),
        loadCatalog: catalogSpy().loadCatalog,
        writeScope: { config: scopeConfig(), tempDir },
        pages: opts.pages,
      }),
    },
  });
  return {
    planned,
    requests,
    checkout,
    runFolder: runFolderPath(process.env, 'todo-app', 'FE-123'),
    worktree: (() => {
      const data = parseEnvelope(planned).data as { run_id?: string } | undefined;
      const stored = query(process.env, 'SELECT run_id FROM runs ORDER BY rowid DESC LIMIT 1')[0]?.run_id;
      const runId = data?.run_id ?? (typeof stored === 'string' ? stored : undefined);
      return typeof runId === 'string'
        ? worktreePath(process.env, 'todo-app', 'FE-123', runId)
        : join(resolveFactoryPaths(process.env).worktreesRoot, 'todo-app', 'FE-123');
    })(),
  };
}

const writes = (content: string, extra: Partial<WorkerScenario> = {}): WorkerScenario => ({
  edits: [{ path: 'plan.md', content }],
  ...extra,
});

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
    expect(envelope.data).toMatchObject({ approvable: true, open_questions: [], parts: 1, max_cost_usd: 5, max_minutes: 30 });
    expect(planEvents()).toEqual([{ valid: true, approvable: true, questions: [] }]);

    const env = process.env;
    const runFolder = runFolderPath(env, 'todo-app', 'FE-123');
    const worktree = worktreePath(env, 'todo-app', 'FE-123', runId);
    const snapshot = JSON.parse(readFileSync(join(artifacts(runFolder, runId), 'ticket.json'), 'utf8')) as {
      ticket: { key: string };
      hash: { algorithm: string; digest: string };
    };
    expect(snapshot.ticket.key).toBe('FE-123');
    expect(snapshot.hash.algorithm).toBe('sha256');
    expect(snapshot.hash.digest).toMatch(SHA256);
    expect(readFileSync(join(artifacts(runFolder, runId), 'plan.md'), 'utf8')).toBe(PLAN_BODY);
    expect(existsSync(join(worktree, 'plan.md'))).toBe(false);
    expect(existsSync(join(artifacts(runFolder, runId), 'report.md'))).toBe(false);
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
      readFileSync(join(artifacts(runFolderPath(process.env, 'todo-app', 'FE-123')), 'ticket.json'), 'utf8'),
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

  test('without an injected source, factory plan reads the ticket through acli once', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const { run, calls } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: VIEW_FIXTURE, exitCode: 0 },
    ]);

    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        plan: createPlanCommand({
          deps: createFakeDeps(),
          run,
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

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(parseEnvelope(planned)).toMatchObject({
      command: 'plan',
      ok: true,
      next_command: 'factory approve FE-123',
      data: { status: 'awaiting_approval', ticket: 'FE-123' },
    });
    expect(calls).toEqual([
      ['acli', AUTH_ARGS],
      ['acli', VIEW_ARGS],
    ]);

    const snapshot = JSON.parse(
      readFileSync(join(artifacts(runFolderPath(process.env, 'todo-app', 'FE-123')), 'ticket.json'), 'utf8'),
    ) as { ticket: Record<string, unknown>; hash: { digest: string } };
    expect(snapshot.ticket).toEqual({
      key: 'FE-123',
      summary: 'Example summary',
      description: 'Example description `src/todos.ts`.\n\n## Acceptance criteria\n\n* Example criterion.\n* Another criterion.',
      acceptanceCriteria: '* Example criterion.\n* Another criterion.',
      status: 'To Do',
      labels: ['example-label'],
      links: ['FE-456'],
    });

    const same = {
      key: 'FE-123',
      summary: 'Example summary',
      description: 'Example description `src/todos.ts`.\n\n## Acceptance criteria\n\n* Example criterion.\n* Another criterion.',
      acceptanceCriteria: '* Example criterion.\n* Another criterion.',
      status: 'To Do',
      labels: ['example-label'],
      links: ['FE-456'],
    };
    expect(() => assertTicketUnchanged(snapshot, same)).not.toThrow();
    expect(() => assertTicketUnchanged(snapshot, { ...same, labels: ['other-label'], links: ['FE-999'] })).not.toThrow();
    try {
      assertTicketUnchanged(snapshot, { ...same, summary: 'Example summary changed' });
      expect.fail('expected a FactoryError refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(FactoryError);
      const refusal = error as FactoryError;
      expect(refusal.code).toBe('ticket_changed');
      expect(refusal.exitCode).toBe(2);
      expect(refusal.nextCommand).toBe('factory plan FE-123');
    }
  });

  test('when acli is missing, factory plan is refused and leaves no run, run folder or worktree', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const { run, calls } = scriptedRun([{ stdout: '', exitCode: 127 }]);

    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        plan: createPlanCommand({
          deps: createFakeDeps(),
          run,
          model: 'test-model',
          probe: probe(),
          loadCatalog: catalogSpy().loadCatalog,
          writeScope: { config: scopeConfig(), tempDir },
        }),
      },
    });

    expect(planned.exitCode).toBe(2);
    expect(parseEnvelope(planned)).toMatchObject({
      command: 'plan',
      ok: false,
      next_command: null,
      errors: [
        {
          code: 'ticket_source_missing',
          message: 'acli is not installed, so factory cannot read the ticket.',
        },
      ],
    });
    expect(calls).toEqual([['acli', AUTH_ARGS]]);
    expect(existsSync(runFolderPath(process.env, 'todo-app', 'FE-123'))).toBe(false);
    expect(existsSync(worktreePath(process.env, 'todo-app', 'FE-123', 'run-1'))).toBe(false);
    // The event log is created before the ticket read. A failed read leaves that file and no run row.
    const db = join(factoryHome, 'factory.db');
    expect(existsSync(db)).toBe(true);
    expect(statSync(db).mode & 0o777).toBe(0o600);
    expect(query(process.env, 'SELECT run_id FROM runs')).toEqual([]);
  });

  test('factory plan FE-123 creates factory.db mode 0600 and the run is awaiting_approval', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const { planned } = await planFe123(checkout, factoryHome);

    expect(planned.exitCode, planned.stderr).toBe(0);
    const db = join(factoryHome, 'factory.db');
    expect(statSync(db).mode & 0o777).toBe(0o600);
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'awaiting_approval' }]);
  });
});

describe('factory plan content', () => {
  test('writes a context pack and names it in the planner prompt', async () => {
    const run = await planWith({ scenario: writes(planBody()) });

    expect(run.planned.exitCode, run.planned.stderr).toBe(0);
    const packPath = join(artifacts(run.runFolder), 'context', 'pack.json');
    const text = readFileSync(packPath, 'utf8');
    const pack = JSON.parse(text) as Record<string, unknown>;
    expect(pack).toEqual({
      schema_version: 1,
      key: 'FE-123',
      summary: 'Example summary',
      description: 'Example description `src/todos.ts`.',
      acceptance_criteria: 'Example criteria',
      criteria: [{ ac: 1, text: 'Example criteria' }],
      status: 'To Do',
      labels: [],
      links: [],
      flow: 'A',
      tier: 'T1',
      base_commit: pack.base_commit,
      gates: {
        lint: 'npm run lint',
        typecheck: 'npm run typecheck',
        test: 'npm test -- --reporter=default --reporter=junit --outputFile.junit=coverage/junit.xml',
        test_one: 'npx vitest run {file} -t {name}',
        test_report: 'coverage/junit.xml',
      },
      gates_cwd: '.',
      protected_globs: [],
      forbidden_globs: [],
    });
    expect(pack.base_commit).toMatch(/^[0-9a-f]{40}$/);
    expect(query(process.env, 'SELECT base_commit FROM runs')).toEqual([{ base_commit: pack.base_commit }]);
    expect(text).not.toContain('"secrets"');
    expect(run.requests).toHaveLength(1);
    expect(run.requests[0]?.prompt).toContain(`Read the context pack at ${packPath}.`);
    expect(run.requests[0]?.prompt).toContain('Change no other file.');
  });

  test('factory plan says that a missing ffmpeg means no video', async () => {
    const { planned } = await planWith({
      scenario: writes(planBody()),
      // The sample's repo config already has ui.
      pages: createFakeBrowserDriver({ ffmpeg: false }),
    });

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(parseEnvelope(planned).message).toContain('npx playwright-core install ffmpeg');
  });

  test('retries a plan once and then stops needs_human naming allowed_paths', async () => {
    const missing = 'plan.md front matter is missing allowed_paths.';
    const bad = '---\ndeny_paths: []\nac_checks: []\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
    const run = await planWith({ scenario: writes(bad, { costUsd: 1 }) });

    expect(run.planned.exitCode).toBe(1);
    const envelope = errorOf(run.planned);
    expect(envelope.errors[0]).toMatchObject({ code: 'plan_invalid', message: missing, where: 'plan.md' });
    expect(envelope.next_command).toBeNull();
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    expect(run.requests).toHaveLength(2);
    expect(run.requests[1]?.prompt).toContain(`The previous plan.md was rejected: ${missing}`);
    expect(query(process.env, "SELECT attempt, status, exit_reason FROM steps WHERE step = 'plan' ORDER BY attempt")).toEqual([
      { attempt: 1, status: 'done', exit_reason: 'ok' },
      { attempt: 2, status: 'done', exit_reason: 'ok' },
    ]);
    expect(existsSync(join(artifacts(run.runFolder), 'plan.md'))).toBe(false);
    expect(existsSync(join(run.worktree, 'plan.md'))).toBe(false);
    expect(planEvents()).toEqual([
      { valid: false, approvable: false, error: missing, questions: [] },
      { valid: false, approvable: false, error: missing, questions: [] },
    ]);
    expect(Object.keys(planEvents()[0] ?? {})).toEqual(['valid', 'approvable', 'error', 'questions']);
    expect(runStops()).toEqual([{ status: 'needs_human', payload: { next: missing } }]);
    expect(usageRows()).toEqual([
      { step: 'plan', cost_usd: 1, usage_source: 'reported' },
      { step: 'plan', cost_usd: 1, usage_source: 'reported' },
    ]);
  });

  test('a protected glob that can never match is config_invalid before the ticket is read', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    appendFileSync(join(factoryHome, 'repos', 'todo-app.yaml'), '\nprotected_globs:\n  - ./.github/**\n');
    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const source = createRecordingTicketSource({ tickets: { 'FE-123': exampleTicket() } });
    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: checkout,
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

    expect(planned.exitCode, planned.stderr).toBe(2);
    expect(errorOf(planned).errors[0]).toMatchObject({
      code: 'config_invalid',
      message: 'Invalid value for "protected_globs.0": "./.github/**" has a "." segment; write it relative to the worktree.',
    });
    expect(source.calls).toEqual([]);
  });

  test('a plan whose allowed path can never match stops after the planner', async () => {
    const message = 'plan.md allowed_paths entry "./src/**" has a "." segment; write it relative to the worktree.';
    const run = await planWith({ scenario: writes(planBody({ paths: 'allowed_paths:\n  - ./src/**\n' })) });

    expect(run.planned.exitCode, run.planned.stderr).toBe(1);
    expect(errorOf(run.planned).errors[0]).toMatchObject({ code: 'plan_invalid', message, where: 'plan.md' });
    expect(run.requests.map((request) => request.stepId)).toEqual(['plan', 'plan']);
    expect(query(process.env, 'SELECT step FROM steps ORDER BY attempt')).toEqual([{ step: 'plan' }, { step: 'plan' }]);
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
  });

  test('a plan whose test file is outside the worktree stops after the planner', async () => {
    const message =
      'plan.md ac_checks entry for criterion 1 test file "../x.test.ts" must be a relative path with no ".." segment and no "*" or "?".';
    const checks = 'ac_checks:\n  - ac: 1\n    test: "../x.test.ts::works"\n';
    const run = await planWith({ scenario: writes(planBody({ checks })) });

    expect(run.planned.exitCode, run.planned.stderr).toBe(1);
    expect(errorOf(run.planned).errors[0]).toMatchObject({ code: 'plan_invalid', message, where: 'plan.md' });
    expect(run.requests.map((request) => request.stepId)).toEqual(['plan', 'plan']);
    expect(query(process.env, 'SELECT step FROM steps ORDER BY attempt')).toEqual([{ step: 'plan' }, { step: 'plan' }]);
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
  });

  test('refuses a plan whose allowed path matches a protected glob', async () => {
    const paths = 'allowed_paths:\n  - src/todos.ts\n  - src/secret.ts\n';
    const run = await planWith({
      scenario: writes(planBody({ paths })),
      repoAppend: 'protected_globs:\n  - src/secret.ts\n',
    });

    expect(run.planned.exitCode).toBe(1);
    expect(errorOf(run.planned).errors[0]).toMatchObject({
      code: 'plan_invalid',
      message: 'plan.md allowed_paths includes src/secret.ts, which matches a protected glob.',
    });
    const pack = JSON.parse(readFileSync(join(artifacts(run.runFolder), 'context', 'pack.json'), 'utf8')) as { protected_globs: string[] };
    expect(pack.protected_globs).toEqual(['src/secret.ts']);
    expect(existsSync(join(artifacts(run.runFolder), 'plan.md'))).toBe(false);
    expect(run.requests).toHaveLength(2);
  });

  test('refuses a plan that leaves out a criterion', async () => {
    const checks = 'ac_checks:\n  - ac: 1\n    manual: "Open the page."\n';
    const run = await planWith({
      scenario: writes(planBody({ checks })),
      ticket: { acceptanceCriteria: '* Example criterion.\n* Another criterion.' },
    });

    expect(run.planned.exitCode).toBe(1);
    expect(errorOf(run.planned).errors[0]).toMatchObject({
      code: 'plan_invalid',
      message: 'plan.md ac_checks has no entry for criterion 2 (Another criterion.).',
    });
    const pack = JSON.parse(readFileSync(join(artifacts(run.runFolder), 'context', 'pack.json'), 'utf8')) as { criteria: unknown };
    expect(pack.criteria).toEqual([
      { ac: 1, text: 'Example criterion.' },
      { ac: 2, text: 'Another criterion.' },
    ]);
  });

  const THREE = { acceptanceCriteria: '* One.\n* Two.\n* Three.' };
  const THREE_CHECKS = `ac_checks:\n${[1, 2, 3].map((ac) => `  - ac: ${ac}\n    test: "test/part-${ac}.test.ts::works"\n`).join('')}`;
  const threeParts = (criteria: readonly string[], path = 'src/todos.ts'): string =>
    `parts:\n${criteria.map((list, index) => `  - title: Part ${index + 1}\n    goal: Do it.\n    allowed_paths: [${path}]\n    criteria: ${list}\n`).join('')}`;

  test('a plan with three parts waits for approval with the cost and time of the whole run (FAC-328)', async () => {
    const run = await planWith({
      scenario: writes(planBody({ checks: THREE_CHECKS, questions: threeParts(['[1]', '[2]', '[3]']) })),
      ticket: THREE,
    });

    expect(run.planned.exitCode, run.planned.stderr).toBe(0);
    const envelope = parseEnvelope(run.planned);
    expect(envelope).toMatchObject({
      next_command: 'factory approve FE-123',
      data: { status: 'awaiting_approval', parts: 3, max_cost_usd: 15, max_minutes: 90 },
    });
    expect(envelope.message).toContain(
      'The plan has 3 parts. The whole run may use at most $15.00 and 90 minutes ($5.00 and 30 minutes for each part).',
    );
  });

  test.each([
    ['a criterion in no part', threeParts(['[1]', '[2]']), 'plan.md parts has no part for criterion 3 (Three.).'],
    ['a criterion in two parts', threeParts(['[1, 2]', '[2, 3]']), 'plan.md parts names criterion 2 2 times. A criterion belongs to exactly one part.'],
    ['a part without a criterion', threeParts(['[1, 2, 3]', '[]']), 'plan.md parts entry 2 key criteria must be a non-empty list of criterion numbers.'],
    [
      'a part path outside the plan',
      threeParts(['[1, 2, 3]'], 'src/other.ts'),
      'plan.md parts entry 1 allowed_paths includes src/other.ts, which is outside the allowed_paths of the plan.',
    ],
  ])('%s is sent back once, then plan_invalid (FAC-328)', async (_name, parts, message) => {
    const run = await planWith({ scenario: writes(planBody({ checks: THREE_CHECKS, questions: parts })), ticket: THREE });

    expect(run.planned.exitCode).toBe(1);
    expect(errorOf(run.planned).errors[0]).toMatchObject({ code: 'plan_invalid', message });
    expect(run.requests).toHaveLength(2);
    expect(run.requests[1]?.prompt).toContain(`The previous plan.md was rejected: ${message}`);
  });

  test('leaves a blocking question awaiting approval and not approvable', async () => {
    const questions =
      'open_questions:\n  - question: "Which file owns the heading?"\n    blocking: true\n  - question: "Is the heading level 2?"\n    blocking: false\n';
    const run = await planWith({ scenario: writes(planBody({ questions })) });

    expect(run.planned.exitCode, run.planned.stderr).toBe(0);
    const envelope = parseEnvelope(run.planned) as unknown as ReturnType<typeof errorOf>;
    expect(envelope).toMatchObject({
      ok: true,
      next_command: null,
      data: { status: 'awaiting_approval', approvable: false, open_questions: ['Which file owns the heading?'] },
    });
    const message = (parseEnvelope(run.planned) as unknown as { message: string }).message;
    expect(message).toContain('Which file owns the heading?');
    expect(message).not.toContain('Is the heading level 2?');
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'awaiting_approval' }]);
    const stored = readFileSync(join(artifacts(run.runFolder), 'plan.md'), 'utf8');
    expect(stored).toContain('Which file owns the heading?');
    expect(stored).toContain('Is the heading level 2?');
    expect(existsSync(join(run.worktree, 'plan.md'))).toBe(false);
    expect(planEvents()).toEqual([{ valid: true, approvable: false, questions: ['Which file owns the heading?'] }]);
    expect(runStops()).toEqual([
      { status: 'awaiting_approval', payload: { next: 'This plan has blocking questions, so it cannot be approved yet.' } },
    ]);
    const status = await capture(['status', 'FE-123'], { cwd: run.checkout });
    expect(status.stdout).toContain('awaiting_approval');
    expect(status.stdout).toContain('cannot be approved yet');
    expect(run.requests).toHaveLength(1);
  });

  test('records the planner cost under the cap', async () => {
    const run = await planWith({ scenario: writes(planBody(), { costUsd: 1 }) });

    expect(run.planned.exitCode, run.planned.stderr).toBe(0);
    expect(usageRows()).toEqual([{ step: 'plan', cost_usd: 1, usage_source: 'reported' }]);
    expect(existsSync(join(artifacts(run.runFolder), 'plan.md'))).toBe(true);
  });

  test('stops at budget when the reported cost is over 5 dollars', async () => {
    const run = await planWith({ scenario: writes(planBody(), { costUsd: 6 }) });

    expect(run.planned.exitCode).toBe(1);
    expect(errorOf(run.planned).errors[0]).toMatchObject({
      code: 'plan_stopped',
      message: 'The plan step for FE-123 stopped as budget.',
    });
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'budget' }]);
    expect(usageRows()).toEqual([{ step: 'plan', cost_usd: 6, usage_source: 'reported' }]);
    expect(existsSync(join(artifacts(run.runFolder), 'plan.md'))).toBe(false);
    const next = String((runStops()[0]?.payload as { next?: string } | undefined)?.next ?? '');
    expect(next).toContain('factory abandon FE-123');
    expect(next).not.toContain('factory resume FE-123');
    expect(errorOf(run.planned).next_command).toBe('factory status FE-123');
  });

  test('a planning cost_missing stop names abandon then plan, not resume', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        plan: createPlanCommand({
          deps: createFakeDeps(),
          source: createRecordingTicketSource({ tickets: { 'FE-123': exampleTicket() } }),
          runtime: ({ deps, log, spawner, processTable }) =>
            createFakeWorkerRuntime({
              scenario: { usage: { inputTokens: 10, outputTokens: 4 } },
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

    expect(planned.exitCode, planned.stderr).toBe(1);
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'cost_missing' }]);
    const next = String((runStops()[0]?.payload as { next?: string } | undefined)?.next ?? '');
    expect(next).toContain('factory abandon FE-123');
    expect(next).not.toContain('resume');
  });
});

const SHADOW_HASH = 'd9227852250428d7839a7af78756e6747ce901d0426f7dd6b282b0a93468caa4';
const shadowRows = () => query(process.env, 'SELECT plan_hash, would_approve, rows_json FROM shadow_verdicts ORDER BY id');
const SHADOW_ROWS = [
  { item: 'front_matter', ok: true, note: 'valid' },
  { item: 'ac_map', ok: true, note: 'complete' },
  { item: 'paths_in_tier', ok: true, note: 'within tier' },
  { item: 'blocking_questions', ok: true, note: 'none' },
];

describe('factory plan shadow verdict', () => {
  test('a valid plan stores a shadow verdict for its hash and stays awaiting_approval', async () => {
    const run = await planWith({ scenario: writes(PLAN_BODY) });

    expect(run.planned.exitCode, run.planned.stderr).toBe(0);
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'awaiting_approval' }]);
    expect(shadowRows()).toEqual([{ plan_hash: SHADOW_HASH, would_approve: 1, rows_json: JSON.stringify(SHADOW_ROWS) }]);
  });

  test('a blocking question stores would_approve false and stays awaiting_approval', async () => {
    const questions =
      'open_questions:\n  - question: "Which file owns the heading?"\n    blocking: true\n  - question: "Is the heading level 2?"\n    blocking: false\n';
    const run = await planWith({ scenario: writes(planBody({ questions })) });

    expect(run.planned.exitCode, run.planned.stderr).toBe(0);
    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'awaiting_approval' }]);
    expect(shadowRows()).toMatchObject([{ would_approve: 0 }]);
    expect(shadowRows()[0]?.rows_json).toBe(
      JSON.stringify([...SHADOW_ROWS.slice(0, 3), { item: 'blocking_questions', ok: false, note: 'Which file owns the heading?' }]),
    );
  });

  test('factory status shows the shadow verdict and the approval for the same plan hash', async () => {
    const run = await planWith({ scenario: writes(PLAN_BODY) });
    expect(run.planned.exitCode, run.planned.stderr).toBe(0);
    const shadowLine = `FE-123  shadow verdict: would approve (plan ${SHADOW_HASH})`;
    const jsonRow = (approval: string) => ({
      rows: [
        {
          status: 'awaiting_approval',
          shadow_would_approve: true,
          shadow_plan_hash: SHADOW_HASH,
          approval,
          approval_plan_hash: SHADOW_HASH,
        },
      ],
    });

    const text = await capture(['status', 'FE-123'], { cwd: run.checkout });
    const json = await capture(['status', 'FE-123', '--json'], { cwd: run.checkout });

    expect(text.exitCode, text.stderr).toBe(0);
    expect(json.exitCode, json.stderr).toBe(0);
    expect(text.stdout).toContain(shadowLine);
    expect(text.stdout).toContain(`FE-123  approval: not approved (plan ${SHADOW_HASH})`);
    expect(parseEnvelope(json).data).toMatchObject(jsonRow('not_approved'));

    const approved = await capture(['approve', 'FE-123', '--json'], {
      cwd: run.checkout,
      commands: { approve: createApproveCommand({ deps: createFakeDeps() }) },
    });
    expect(approved.exitCode, approved.stderr).toBe(0);
    const textAfter = await capture(['status', 'FE-123'], { cwd: run.checkout });
    const jsonAfter = await capture(['status', 'FE-123', '--json'], { cwd: run.checkout });

    expect(textAfter.exitCode, textAfter.stderr).toBe(0);
    expect(jsonAfter.exitCode, jsonAfter.stderr).toBe(0);
    expect(textAfter.stdout).toContain(shadowLine);
    expect(textAfter.stdout).toContain(`FE-123  approval: approved (plan ${SHADOW_HASH})`);
    expect(parseEnvelope(jsonAfter).data).toMatchObject(jsonRow('approved'));
  });

  test('a worktree destination that already exists stops factory plan as refused with the error next', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    mkdirSync(worktreePath(process.env, 'todo-app', 'FE-123', 'run_0001'), { recursive: true });
    const { planned } = await planFe123(checkout, factoryHome);

    expect(planned.exitCode, planned.stderr).toBe(2);
    expect(errorOf(planned).errors[0]).toMatchObject({ code: 'worktree_invalid' });
    expect(query(process.env, 'SELECT run_id, status FROM runs')).toEqual([{ run_id: 'run_0001', status: 'refused' }]);
    expect(runStops()).toEqual([
      {
        status: 'refused',
        payload: { next: 'Remove it with removeWorktree, or pick another ticket. Existing content is never overwritten.' },
      },
    ]);
    expect(existsSync(join(artifacts(runFolderPath(process.env, 'todo-app', 'FE-123'), 'run_0001'), 'report.md'))).toBe(false);
  });
});

