import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createApproveCommand } from '../../src/cli/approve.js';
import { runCli, type RunCliOptions } from '../../src/cli/main.js';
import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { planOf } from '../../src/inspect/step.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource, type Ticket } from '../../src/ports/ticket-source.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { transition } from '../../src/run-state/transition.js';
import type { WorkerRuntime } from '../../src/worker-runtime/types.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario, type WorkerScenario } from '../support/fake-worker.js';
import { catalogSpy } from '../support/preflight.js';
import { git, gitSucceeds } from '../support/work-repo.js';
import { scopeConfig } from '../support/write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const PLAN_ONLY = loadScenario(join(SCENARIOS, 'plan-only.json'));
const BUG_PLAN = loadScenario(join(SCENARIOS, 'plan-only-bug.json'));
/** `toggles only the todo with the given id` is in src/todos.test.ts at the todo-v0 commit. */
const OLD_TEST = 'src/todos.test.ts::toggles only the todo with the given id';
const OLD_TEST_ERROR = `plan.md repro test ${OLD_TEST} already exists at the base commit. Name a new test.`;
const OLD_TEST_PLAN = (BUG_PLAN.edits?.[0]?.content ?? '').replaceAll('src/todos.test.ts::ticks only the chosen todo', OLD_TEST);
const MANUAL_PLAN: WorkerScenario = {
  edits: [
    {
      path: 'plan.md',
      content:
        '---\nallowed_paths:\n  - src/todos.ts\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\n  - ac: 2\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n',
    },
  ],
  costUsd: 1,
};
const BUILD_EDIT: WorkerScenario = {
  edits: [{ path: 'src/todos.ts', content: 'export const todos = [];\n' }],
  costUsd: 1,
};
const REVIEW_APPROVE = loadScenario(join(SCENARIOS, 'review-approve.json'));
const A_ORDER = [
  'preflight',
  'routing',
  'planning',
  'awaiting_approval',
  'building',
  'gating',
  'verifying',
  'reviewing',
  'opening_pr',
] as const;

const createdHomes: string[] = [];
let previousFactoryHome: string | undefined;
let previousHome: string | undefined;

afterEach(() => {
  if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
  else {
    process.env.FACTORY_HOME = previousFactoryHome;
    previousFactoryHome = undefined;
  }
  if (previousHome === undefined) delete process.env.HOME;
  else {
    process.env.HOME = previousHome;
    previousHome = undefined;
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

function query(sql: string, ...params: Array<string | number | null>): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    return reader.query(sql, ...params);
  } finally {
    reader.close();
  }
}

async function arrange(): Promise<{ factoryHome: string; checkout: string }> {
  previousFactoryHome ??= process.env.FACTORY_HOME;
  previousHome ??= process.env.HOME;
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-flow-e-l3-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  writeFileSync(join(factoryHome, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  process.env.FACTORY_HOME = factoryHome;
  process.env.HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return { factoryHome, checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app') };
}

function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    key: 'FE-123',
    summary: 'Example summary',
    description: '`src/todos.ts`',
    acceptanceCriteria: 'Example criteria',
    status: 'To Do',
    ...overrides,
  };
}

interface Box {
  factoryHome: string;
  checkout: string;
  deps: ReturnType<typeof createFakeDeps>;
}

function runtimeOf(scenarioFor: (stepId: string) => WorkerScenario) {
  return ({ deps, log, spawner, processTable }: Parameters<NonNullable<PlanCommandOptions['runtime']>>[0]): WorkerRuntime => {
    const play = (scenario: WorkerScenario) =>
      createFakeWorkerRuntime({ scenario, spawner, processTable, deps, eventLog: log });
    const inner = play(scenarioFor('plan'));
    return {
      ...inner,
      start: (request) => play(scenarioFor(request.stepId)).start(request),
    };
  };
}

function planOptions(box: Box, tickets: Ticket[], scenarioFor: (stepId: string) => WorkerScenario): PlanCommandOptions {
  const tempDir = join(box.factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  return {
    deps: box.deps,
    source: createRecordingTicketSource({ tickets: Object.fromEntries(tickets.map((t) => [t.key, t])) }),
    runtime: runtimeOf(scenarioFor),
    model: 'test-model',
    probe: {
      processVersion: 'v24.1.0',
      runGitVersion: async () => 'git version 2.47.1',
    },
    loadCatalog: catalogSpy().loadCatalog,
    writeScope: { config: scopeConfig(), tempDir },
  };
}

async function arrangeBox(): Promise<Box> {
  const home = await arrange();
  return { ...home, deps: createFakeDeps() };
}

const errorOf = (run: CliRun) =>
  parseEnvelope(run) as unknown as {
    errors: Array<{ code: string; message: string; next?: string }>;
  };

const runRow = () => query('SELECT run_id, flow, tier, status FROM runs WHERE ticket = ?', 'FE-123')[0];

function statusTos(): string[] {
  return query("SELECT payload_json FROM events WHERE type = 'run_status' ORDER BY id").map((row) => {
    const payload = JSON.parse(String(row.payload_json)) as { to: string };
    return payload.to;
  });
}

const planContracts = () =>
  query("SELECT payload_json FROM events WHERE type = 'plan_contract' ORDER BY id").map((row): unknown => JSON.parse(String(row.payload_json)));

const planBug = (box: Box, scenarioFor: (stepId: string) => WorkerScenario) =>
  capture(['plan', 'FE-123', '--json'], {
    cwd: box.checkout,
    commands: { plan: createPlanCommand(planOptions(box, [ticket({ labels: ['bug'] })], scenarioFor)) },
  });

describe('flow-aware phases', () => {
  test('a bug ticket at T1 records flow E, tier T1 and rule label:bug+tier:T1', async () => {
    const box = await arrangeBox();
    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: box.checkout,
      commands: { plan: createPlanCommand(planOptions(box, [ticket({ labels: ['bug'] })], () => BUG_PLAN)) },
    });

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(runRow()).toMatchObject({ flow: 'E', tier: 'T1', status: 'awaiting_approval' });
    const route = query("SELECT payload_json FROM events WHERE type = 'route'")[0];
    expect(JSON.parse(String(route?.payload_json))).toMatchObject({
      flow: 'E',
      tier: 'T1',
      rule: 'label:bug+tier:T1',
    });
  });

  test('a flow E plan stores its repro block on the plan_contract event and stays readable in the inspector', async () => {
    const box = await arrangeBox();
    const planned = await planBug(box, () => BUG_PLAN);

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(planContracts()).toEqual([
      {
        valid: true,
        approvable: true,
        questions: [],
        repro: {
          test: 'src/todos.test.ts::ticks only the chosen todo',
          approach: 'Add two todos, then tick the second.',
          expected_failure: 'The first todo is done.',
        },
      },
    ]);
    const { run_id, repo } = query('SELECT run_id, repo FROM runs')[0] ?? {};
    expect(planOf(process.env, String(repo), 'FE-123', String(run_id))).toMatchObject({ gap: false, rows: [{ ac: 1 }] });
  });

  test('a flow E plan with no repro is retried once and then stops needs_human', async () => {
    const box = await arrangeBox();
    const planned = await planBug(box, () => PLAN_ONLY);

    const error = 'plan.md front matter key repro is required for flow E.';
    expect(planned.exitCode).toBe(1);
    expect(errorOf(planned).errors[0]).toMatchObject({ code: 'plan_invalid', message: error });
    expect(planContracts()).toEqual([
      { valid: false, approvable: false, error, questions: [] },
      { valid: false, approvable: false, error, questions: [] },
    ]);
    expect(runRow()?.status).toBe('needs_human');
  });

  test('a flow E plan that names a test of the base commit is refused', async () => {
    const box = await arrangeBox();
    const planned = await planBug(box, () => ({ edits: [{ path: 'plan.md', content: OLD_TEST_PLAN }], costUsd: 1 }));

    expect(planned.exitCode).toBe(1);
    expect(errorOf(planned).errors[0]).toMatchObject({ code: 'plan_invalid', message: OLD_TEST_ERROR });
  });

  test('approve refuses a hand edit that names a test of the base commit', async () => {
    const box = await arrangeBox();
    expect((await planBug(box, () => BUG_PLAN)).exitCode).toBe(0);
    const { run_id, repo } = query('SELECT run_id, repo FROM runs')[0] ?? {};
    writeFileSync(openRunFolder(process.env, { repo: String(repo), ticket: 'FE-123' }).run(String(run_id)).plan.path, OLD_TEST_PLAN);

    const approved = await capture(['approve', 'FE-123', '--json'], {
      cwd: box.checkout,
      commands: { approve: createApproveCommand({ deps: box.deps }) },
    });

    expect(approved.exitCode).toBe(2);
    expect(errorOf(approved).errors[0]).toMatchObject({ code: 'plan_invalid', message: OLD_TEST_ERROR });
  });

  test('an approved flow E run enters reproducing and not building', async () => {
    const box = await arrangeBox();
    const tickets = [ticket({ labels: ['bug'] })];
    const options = planOptions(box, tickets, () => BUG_PLAN);
    expect((await capture(['plan', 'FE-123', '--json'], { cwd: box.checkout, commands: { plan: createPlanCommand(options) } })).exitCode).toBe(0);
    expect(
      (
        await capture(['approve', 'FE-123', '--json'], {
          cwd: box.checkout,
          commands: { approve: createApproveCommand({ deps: box.deps }) },
        })
      ).exitCode,
    ).toBe(0);

    const ran = await capture(['run', 'FE-123', '--json'], {
      cwd: box.checkout,
      commands: {
        run: createRunCommand({
          ...options,
          codeHost: createRecordingCodeHost({}),
          installRun: () => Promise.resolve({ exitCode: 0 }),
          gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
        }),
      },
    });

    expect(ran.exitCode, ran.stderr).toBe(1);
    const later = statusTos().slice(statusTos().indexOf('awaiting_approval') + 1);
    expect(later[0]).toBe('reproducing');
    expect(later).not.toContain('building');
    expect(runRow()?.status).toBe('needs_human');
  });

  test('a flow A run walks the M2 phase order', async () => {
    const box = await arrangeBox();
    const tickets = [ticket({ acceptanceCriteria: 'Example criteria' })];
    const options = planOptions(box, tickets, (stepId) => {
      if (stepId === 'plan') return MANUAL_PLAN;
      if (stepId.startsWith('review')) return REVIEW_APPROVE;
      return BUILD_EDIT;
    });
    expect((await capture(['plan', 'FE-123', '--json'], { cwd: box.checkout, commands: { plan: createPlanCommand(options) } })).exitCode).toBe(0);
    expect(
      (
        await capture(['approve', 'FE-123', '--json'], {
          cwd: box.checkout,
          commands: { approve: createApproveCommand({ deps: box.deps }) },
        })
      ).exitCode,
    ).toBe(0);
    if (!gitSucceeds(box.checkout, 'remote', 'get-url', 'origin')) {
      git(box.checkout, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
    }
    const host = createRecordingCodeHost({});
    host.allow('push');
    host.allow('openDraftPr');
    const ran = await capture(['run', 'FE-123', '--json'], {
      cwd: box.checkout,
      commands: {
        run: createRunCommand({
          ...options,
          codeHost: host,
          installRun: () => Promise.resolve({ exitCode: 0 }),
          gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
        }),
      },
    });

    expect(ran.exitCode, ran.stderr).toBe(0);
    expect(['preflight', ...statusTos().filter((status) => (A_ORDER as readonly string[]).includes(status))]).toEqual([...A_ORDER]);
  });

  test('a review ticket is refused and the next action names factory review', async () => {
    const box = await arrangeBox();
    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: box.checkout,
      commands: { plan: createPlanCommand(planOptions(box, [ticket({ labels: ['review'] })], () => PLAN_ONLY)) },
    });

    expect(planned.exitCode, planned.stderr).toBe(2);
    expect(errorOf(planned).errors[0]).toMatchObject({ code: 'route_refused' });
    expect(errorOf(planned).errors[0]?.next).toContain('factory review');
  });

  test('a chore ticket is still refused as flow H not available yet', async () => {
    const box = await arrangeBox();
    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: box.checkout,
      commands: { plan: createPlanCommand(planOptions(box, [ticket({ labels: ['chore'] })], () => PLAN_ONLY)) },
    });

    expect(planned.exitCode, planned.stderr).toBe(2);
    expect(errorOf(planned).errors[0]?.message).toBe('Flow H is not available yet. H runs only at T0.');
  });

  test('factory status --json shows a flow E run arranged in reproducing', async () => {
    const box = await arrangeBox();
    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: box.checkout,
      commands: { plan: createPlanCommand(planOptions(box, [ticket({ labels: ['bug'] })], () => BUG_PLAN)) },
    });
    expect(planned.exitCode, planned.stderr).toBe(0);
    const runId = String(runRow()?.run_id);
    const log = openEventLog({ env: process.env, deps: box.deps });
    const reader = openEventLogReadOnly({ env: process.env });
    try {
      transition({ env: process.env, deps: box.deps, log, reader }, runId, 'reproducing');
    } finally {
      reader.close();
      log.close();
    }

    const json = await capture(['status', 'FE-123', '--json'], { cwd: box.checkout });
    expect(json.exitCode, json.stderr).toBe(0);
    const rows = (parseEnvelope(json).data as { rows: Array<Record<string, unknown>> }).rows;
    expect(rows[0]).toMatchObject({ ticket: 'FE-123', flow: 'E', status: 'reproducing' });
  });
});
